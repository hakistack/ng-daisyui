import type { ContractStatus, FormManifest } from '../contracts.js';
import { diag, FormspecError, hasErrors, type Diagnostic } from '../diagnostics.js';
import { canonicalStringify, isPlainObject, toFrozenJson, type JsonValue } from '../json.js';
import { compileForm } from '../plan/compile.js';
import { checkOperations } from './operations.js';
import { compareSemver, isSemver } from './semver.js';

export const MANIFEST_ID = /^[a-z0-9][a-z0-9._-]*$/;
const MAX_ID_LENGTH = 200;
const STATUSES = new Set<ContractStatus>(['draft', 'published', 'deprecated']);
const LOCALE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/;
const OPERATION_KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;
const DIGEST = /^[0-9a-f]{64}$/;
const KNOWN_KEYS = new Set([
  'formspec',
  'id',
  'version',
  'status',
  'title',
  'description',
  'schema',
  'uiSchema',
  'extensions',
  'engine',
  'plugins',
  'locales',
  'capabilities',
  'operations',
  'migratesFrom',
  'integrity',
]);

export interface ValidateManifestOptions {
  /** Plugin operation names available to the contract's expressions (`x:<name>`), as for `compileForm`. */
  pluginOps?: readonly string[];
}

export interface ManifestValidation {
  /** Frozen, normalized copy; present only when there are no error diagnostics. */
  manifest?: FormManifest;
  diagnostics: Diagnostic[];
}

/**
 * Checks a manifest's shape and compiles its schema + UI schema. Never throws: problems are diagnostics
 * (`INVALID_MANIFEST` for the manifest envelope, compiler codes for the schema and UI schema).
 */
export function validateManifest(input: unknown, options: ValidateManifestOptions = {}): ManifestValidation {
  const diagnostics: Diagnostic[] = [];
  const bad = (message: string, at: string) => diagnostics.push(diag('INVALID_MANIFEST', message, at));
  let m: JsonValue | undefined;
  try {
    m = toFrozenJson(input);
  } catch (e) {
    bad((e as Error).message, '#');
    return { diagnostics };
  }
  if (!isPlainObject(m)) {
    bad('A manifest must be a JSON object', '#');
    return { diagnostics };
  }

  if (m['formspec'] !== '1') bad('"formspec" must be "1"', '#/formspec');
  const id = m['id'];
  if (typeof id !== 'string' || id.length > MAX_ID_LENGTH || !MANIFEST_ID.test(id)) {
    bad(`"id" must match ${MANIFEST_ID.source} (at most ${MAX_ID_LENGTH} characters)`, '#/id');
  }
  const version = m['version'];
  if (!isSemver(version)) bad('"version" must be a semantic version (MAJOR.MINOR.PATCH)', '#/version');
  if (m['status'] !== undefined && !STATUSES.has(m['status'] as ContractStatus)) {
    bad('"status" must be draft, published or deprecated', '#/status');
  }
  for (const key of ['title', 'description', 'extensions'] as const) {
    if (m[key] !== undefined && typeof m[key] !== 'string') bad(`"${key}" must be a string`, `#/${key}`);
  }
  for (const key of Object.keys(m)) {
    if (!KNOWN_KEYS.has(key)) diagnostics.push(diag('INVALID_MANIFEST', `Unknown manifest member "${key}"`, `#/${key}`, 'warning'));
  }

  const engine = m['engine'];
  if (engine !== undefined) {
    if (!isPlainObject(engine)) bad('"engine" must be an object', '#/engine');
    else if (engine['formspec'] !== undefined && typeof engine['formspec'] !== 'string') {
      bad('"engine.formspec" must be a version range string', '#/engine/formspec');
    }
  }

  const plugins = m['plugins'];
  if (plugins !== undefined) {
    if (!Array.isArray(plugins)) bad('"plugins" must be an array', '#/plugins');
    else {
      const names = new Set<string>();
      plugins.forEach((p, i) => {
        const at = `#/plugins/${i}`;
        if (!isPlainObject(p) || typeof p['name'] !== 'string' || p['name'] === '') {
          bad('A plugin needs a non-empty "name"', at);
          return;
        }
        if (typeof p['version'] !== 'string' || p['version'] === '') bad('A plugin needs a "version" string', `${at}/version`);
        if (typeof p['required'] !== 'boolean') bad('A plugin needs "required": true | false', `${at}/required`);
        if (names.has(p['name'])) bad(`Plugin "${p['name']}" is listed twice`, at);
        names.add(p['name']);
      });
    }
  }

  const locales = m['locales'];
  if (locales !== undefined) {
    if (!isPlainObject(locales)) bad('"locales" must map locale tags to message catalogs', '#/locales');
    else {
      for (const [tag, catalog] of Object.entries(locales)) {
        const at = `#/locales/${tag}`;
        if (!LOCALE.test(tag)) bad(`"${tag}" is not a locale tag`, at);
        if (!isPlainObject(catalog)) bad('A message catalog must be an object of strings', at);
        else for (const [k, v] of Object.entries(catalog)) if (typeof v !== 'string') bad(`Message "${k}" must be a string`, `${at}/${k}`);
      }
    }
  }

  const capabilities = m['capabilities'];
  if (capabilities !== undefined && (!Array.isArray(capabilities) || capabilities.some((c) => typeof c !== 'string' || c === ''))) {
    bad('"capabilities" must be an array of non-empty strings', '#/capabilities');
  }

  const operations = m['operations'];
  if (operations !== undefined) {
    if (!isPlainObject(operations)) bad('"operations" must map operation keys to operation ids', '#/operations');
    else {
      for (const [key, value] of Object.entries(operations)) {
        if (!OPERATION_KEY.test(key)) bad(`Operation key "${key}" must match ${OPERATION_KEY.source}`, `#/operations/${key}`);
        if (typeof value !== 'string' || value === '') bad('An operation id must be a non-empty string', `#/operations/${key}`);
      }
    }
  }

  const migratesFrom = m['migratesFrom'];
  if (migratesFrom !== undefined) {
    if (!isPlainObject(migratesFrom)) bad('"migratesFrom" must be an object', '#/migratesFrom');
    else {
      const from = migratesFrom['version'];
      if (!isSemver(from)) bad('"migratesFrom.version" must be a semantic version', '#/migratesFrom/version');
      else if (isSemver(version) && compareSemver(from, version) >= 0) {
        bad('"migratesFrom.version" must be lower than "version"', '#/migratesFrom/version');
      }
      diagnostics.push(...checkOperations(migratesFrom['operations'], '#/migratesFrom/operations').diagnostics);
    }
  }

  const integrity = m['integrity'];
  if (integrity !== undefined) {
    if (!isPlainObject(integrity) || integrity['algorithm'] !== 'sha-256' || typeof integrity['digest'] !== 'string') {
      bad('"integrity" must be { algorithm: "sha-256", digest }', '#/integrity');
    } else if (!DIGEST.test(integrity['digest'])) {
      bad('"integrity.digest" must be 64 lowercase hex characters', '#/integrity/digest');
    }
  }

  const schema = m['schema'];
  if (schema === undefined) bad('"schema" is required', '#/schema');
  else if (typeof schema !== 'boolean' && !isPlainObject(schema)) bad('"schema" must be a JSON Schema (object or boolean)', '#/schema');
  else {
    const uiSchema = m['uiSchema'];
    if (uiSchema !== undefined && !isPlainObject(uiSchema)) bad('"uiSchema" must be an object', '#/uiSchema');
    else diagnostics.push(...compileForm({ schema, uiSchema, pluginOps: options.pluginOps }).diagnostics);
  }

  return hasErrors(diagnostics) ? { diagnostics } : { manifest: m as unknown as FormManifest, diagnostics };
}

function withoutIntegrity(manifest: FormManifest): Record<string, unknown> {
  const copy = toFrozenJson(manifest);
  if (!isPlainObject(copy)) throw new FormspecError('INVALID_MANIFEST', 'A manifest must be a JSON object');
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(copy)) if (k !== 'integrity') out[k] = copy[k];
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** Lowercase hex SHA-256 of the canonical serialization (sorted keys) of the manifest without `integrity`. */
export function contractDigest(manifest: FormManifest): Promise<string> {
  return sha256Hex(canonicalStringify(withoutIntegrity(manifest)));
}

function deepFreeze<T>(value: T): T {
  return toFrozenJson(value) as T;
}

function firstErrors(diagnostics: readonly Diagnostic[]): string {
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const shown = errors.slice(0, 3).map((d) => (d.at ? `${d.message} (${d.at})` : d.message));
  return `Invalid manifest: ${shown.join('; ')}${errors.length > 3 ? ` (+${errors.length - 3} more)` : ''}`;
}

/**
 * Validates and seals a contract: returns a deep-frozen copy with `status: 'published'` and `integrity`.
 * Throws `FormspecError('INVALID_MANIFEST')` when the manifest has errors or is deprecated.
 */
export async function publishContract(manifest: FormManifest, options: ValidateManifestOptions = {}): Promise<FormManifest> {
  const result = validateManifest(manifest, options);
  if (!result.manifest) throw new FormspecError('INVALID_MANIFEST', firstErrors(result.diagnostics));
  if (result.manifest.status === 'deprecated') throw new FormspecError('INVALID_MANIFEST', 'A deprecated contract cannot be published');
  return seal({ ...withoutIntegrity(result.manifest), status: 'published' } as unknown as FormManifest);
}

/** Recomputes `integrity` over the given content (internal: used for publish and deprecation). */
export async function seal(manifest: FormManifest): Promise<FormManifest> {
  const body = withoutIntegrity(manifest);
  const digest = await contractDigest(body as unknown as FormManifest);
  return deepFreeze({ ...body, integrity: { algorithm: 'sha-256', digest } } as unknown as FormManifest);
}

/** True when the manifest carries a SHA-256 `integrity` that matches its content. Never throws. */
export async function verifyContract(manifest: FormManifest): Promise<boolean> {
  try {
    if (!isPlainObject(manifest)) return false;
    const integrity = (manifest as unknown as Record<string, unknown>)['integrity'];
    if (!isPlainObject(integrity) || integrity['algorithm'] !== 'sha-256' || typeof integrity['digest'] !== 'string') return false;
    return (await contractDigest(manifest)) === integrity['digest'];
  } catch {
    return false;
  }
}
