import type { ContractStatus, FormManifest } from '../contracts.js';
import { FormspecError } from '../diagnostics.js';
import { canonicalStringify, isPlainObject, toFrozenJson } from '../json.js';
import { MANIFEST_ID, publishContract, seal, validateManifest, verifyContract, type ValidateManifestOptions } from './manifest.js';
import { compareSemver, isSemver } from './semver.js';

export interface ContractListing {
  readonly id: string;
  readonly version: string;
  readonly status: ContractStatus;
  /** Present for published and deprecated versions. */
  readonly digest?: string;
}

/**
 * Versioned store of form contracts. Drafts are mutable; published versions are immutable (their content can
 * only move to `deprecated`, which re-seals the integrity digest over the new status). Every read of a sealed
 * version verifies its integrity.
 */
export interface ContractRegistry {
  /** Stores (or replaces) a draft. Fails when the version is already published or deprecated. */
  saveDraft(manifest: FormManifest): Promise<FormManifest>;
  /** Seals a stored draft (status `published` + integrity). Fails when it is not a draft. */
  publish(id: string, version: string): Promise<FormManifest>;
  get(id: string, version: string): Promise<FormManifest | undefined>;
  /** Highest published version by semver precedence (drafts too with `includeDrafts`). Deprecated versions are skipped. */
  latest(id: string, options?: { includeDrafts?: boolean }): Promise<FormManifest | undefined>;
  /** Every version of a contract, ascending by semver precedence. */
  list(id: string): Promise<readonly ContractListing[]>;
  deprecate(id: string, version: string): Promise<FormManifest>;
}

/** Text storage a registry runs on (memory, IndexedDB, a database row, an object store…). */
export interface ContractStorage {
  read(key: string): Promise<string | undefined>;
  write(key: string, text: string): Promise<void>;
  /** Keys starting with `prefix`. */
  keys(prefix: string): Promise<readonly string[]>;
}

function keyOf(id: string, version: string): string {
  return `${id}@${version}`;
}

function checkKey(id: unknown, version: unknown): void {
  if (typeof id !== 'string' || !MANIFEST_ID.test(id))
    throw new FormspecError('INVALID_MANIFEST', `Invalid contract id ${JSON.stringify(id)}`);
  if (!isSemver(version)) throw new FormspecError('INVALID_MANIFEST', `Invalid contract version ${JSON.stringify(version)}`);
}

function parseStored(text: string, key: string): FormManifest {
  let value: unknown;
  try {
    value = toFrozenJson(JSON.parse(text));
  } catch {
    throw new FormspecError('INVALID_MANIFEST', `Stored contract ${key} is not valid JSON`);
  }
  if (!isPlainObject(value)) throw new FormspecError('INVALID_MANIFEST', `Stored contract ${key} is not a manifest`);
  return value as unknown as FormManifest;
}

/** Builds a registry over any text storage. */
export function createContractRegistry(storage: ContractStorage, options: ValidateManifestOptions = {}): ContractRegistry {
  const load = async (id: string, version: string): Promise<FormManifest | undefined> => {
    const key = keyOf(id, version);
    const text = await storage.read(key);
    if (text === undefined) return undefined;
    const m = parseStored(text, key);
    if (m.id !== id || m.version !== version)
      throw new FormspecError('INVALID_MANIFEST', `Stored contract ${key} has a different identity`);
    if (m.status === 'published' || m.status === 'deprecated') {
      if (!(await verifyContract(m))) throw new FormspecError('INVALID_MANIFEST', `Integrity check failed for ${key}`);
    }
    return m;
  };
  const store = (m: FormManifest) => storage.write(keyOf(m.id, m.version), canonicalStringify(m));
  const versionsOf = async (id: string): Promise<string[]> => {
    const prefix = `${id}@`;
    return (await storage.keys(prefix))
      .map((k) => k.slice(prefix.length))
      .filter((v) => isSemver(v))
      .sort(compareSemver);
  };

  return {
    async saveDraft(manifest) {
      const result = validateManifest(manifest, options);
      if (!result.manifest) {
        const first = result.diagnostics.find((d) => d.severity === 'error');
        throw new FormspecError('INVALID_MANIFEST', `Invalid manifest: ${first?.message ?? 'unknown error'}`, first?.at);
      }
      const { id, version } = result.manifest;
      const existing = await load(id, version);
      if (existing && existing.status !== 'draft' && existing.status !== undefined) {
        throw new FormspecError('INVALID_MANIFEST', `${keyOf(id, version)} is ${existing.status} and immutable`);
      }
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(result.manifest)) if (k !== 'integrity') body[k] = v;
      const draft = toFrozenJson({ ...body, status: 'draft' }) as unknown as FormManifest;
      await store(draft);
      return draft;
    },
    async publish(id, version) {
      checkKey(id, version);
      const existing = await load(id, version);
      if (!existing) throw new FormspecError('INVALID_MANIFEST', `${keyOf(id, version)} does not exist`);
      if (existing.status !== 'draft' && existing.status !== undefined) {
        throw new FormspecError(
          'INVALID_MANIFEST',
          `${keyOf(id, version)} is already ${existing.status}; published versions are immutable`,
        );
      }
      const published = await publishContract(existing, options);
      await store(published);
      return published;
    },
    async get(id, version) {
      checkKey(id, version);
      return load(id, version);
    },
    async latest(id, opts = {}) {
      checkKey(id, '0.0.0');
      const versions = await versionsOf(id);
      for (let i = versions.length - 1; i >= 0; i--) {
        const m = await load(id, versions[i]);
        if (!m) continue;
        if (m.status === 'published' || (opts.includeDrafts && (m.status === 'draft' || m.status === undefined))) return m;
      }
      return undefined;
    },
    async list(id) {
      checkKey(id, '0.0.0');
      const out: ContractListing[] = [];
      for (const version of await versionsOf(id)) {
        const m = await load(id, version);
        if (!m) continue;
        const status = m.status ?? 'draft';
        out.push(Object.freeze(m.integrity ? { id, version, status, digest: m.integrity.digest } : { id, version, status }));
      }
      return Object.freeze(out);
    },
    async deprecate(id, version) {
      checkKey(id, version);
      const existing = await load(id, version);
      if (!existing) throw new FormspecError('INVALID_MANIFEST', `${keyOf(id, version)} does not exist`);
      if (existing.status === 'deprecated') return existing;
      if (existing.status !== 'published') throw new FormspecError('INVALID_MANIFEST', 'Only published versions can be deprecated');
      const deprecated = await seal({ ...existing, status: 'deprecated' });
      await store(deprecated);
      return deprecated;
    },
  };
}

/**
 * In-memory registry. Pass `storage` to share or inspect the backing map (keys `<id>@<version>`, values
 * canonical JSON).
 */
export function createMemoryRegistry(options: ValidateManifestOptions & { storage?: Map<string, string> } = {}): ContractRegistry {
  const map = options.storage ?? new Map<string, string>();
  const storage: ContractStorage = {
    read: async (key) => map.get(key),
    write: async (key, text) => {
      map.set(key, text);
    },
    keys: async (prefix) => [...map.keys()].filter((k) => k.startsWith(prefix)),
  };
  return createContractRegistry(storage, { pluginOps: options.pluginOps });
}
