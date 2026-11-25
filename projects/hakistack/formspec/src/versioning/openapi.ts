import { JSON_SCHEMA_2020_12, type FormManifest, type JsonSchema } from '../contracts.js';
import { diag, type Diagnostic } from '../diagnostics.js';
import { isPlainObject, toFrozenJson, type JsonValue } from '../json.js';
import { escapeToken } from '../pointer.js';
import { forEachSubschema } from '../plan/schema-index.js';

/** OpenAPI 3.1 document as plain JSON. */
export type OpenApiDocument = { [key: string]: JsonValue };

export interface ToOpenApiOptions {
  title?: string;
  serverUrl?: string;
}

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
const COMPONENT_NAME = /^[a-zA-Z0-9._-]+$/;
const ERRORS_COMPONENT = 'FormspecValidationErrors';

/** `acme.onboarding` → `AcmeOnboarding`. */
export function pascalCaseId(id: string): string {
  const name = id
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
  return /^[A-Za-z]/.test(name) ? name : `Form${name}`;
}

type Mutable = Record<string, unknown>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function decodeTokens(fragment: string): string[] | undefined {
  // `fragment` excludes the leading `#`.
  if (fragment === '') return [];
  if (!fragment.startsWith('/')) return undefined;
  try {
    return fragment
      .slice(1)
      .split('/')
      .map((t) => decodeURIComponent(t).replace(/~1/g, '/').replace(/~0/g, '~'));
  } catch {
    return undefined;
  }
}

function encodeTokens(tokens: readonly string[]): string {
  return tokens.map((t) => '/' + escapeToken(t)).join('');
}

/** Rewrites every `$ref` reachable through schema keywords (never inside `const`/`enum`/`default` data). */
function rewriteRefs(schema: unknown, fn: (ref: string, at: string) => string): void {
  const visit = (s: unknown, at: string) => {
    if (!isPlainObject(s)) return;
    if (typeof s['$ref'] === 'string') s['$ref'] = fn(s['$ref'], `${at}/$ref`);
    forEachSubschema(s as never, (sub, segments) => visit(sub, `${at}/${segments.map(escapeToken).join('/')}`));
  };
  visit(schema, '#');
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = COMPONENT_NAME.test(base) ? base : base.replace(/[^a-zA-Z0-9._-]/g, '_') || 'Schema';
  if (taken.has(name)) {
    let i = 2;
    while (taken.has(`${name}_${i}`)) i++;
    name = `${name}_${i}`;
  }
  taken.add(name);
  return name;
}

const VALIDATION_ERRORS: JsonValue = {
  type: 'object',
  required: ['issues'],
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['pointer', 'keyword', 'message'],
        properties: {
          pointer: { type: 'string' },
          keyword: { type: 'string' },
          message: { type: 'string' },
          ruleId: { type: 'string' },
        },
      },
    },
  },
};

/**
 * OpenAPI 3.1 description of a contract: the data schema as `components.schemas[<PascalCase id>]` (its `$defs`
 * hoisted next to it, internal references rewritten), and one `POST /forms/{id}/{key}` per manifest operation.
 * `x-*` keywords are kept (OpenAPI allows extensions). The root `$schema` / `$id` are dropped
 * (`jsonSchemaDialect` declares 2020-12; a root `$id` would change how component references resolve).
 */
export function toOpenApi(manifest: FormManifest, options: ToOpenApiOptions = {}): OpenApiDocument {
  const taken = new Set<string>();
  const main = uniqueName(pascalCaseId(manifest.id), taken);
  const errors = uniqueName(ERRORS_COMPONENT, taken);
  const root = clone(manifest.schema) as JsonSchema;
  const schemas: Record<string, unknown> = {};
  const defNames = new Map<string, string>();
  if (isPlainObject(root)) {
    const defs = (root as Mutable)['$defs'];
    delete (root as Mutable)['$defs'];
    delete (root as Mutable)['$schema'];
    delete (root as Mutable)['$id'];
    if (isPlainObject(defs)) for (const name of Object.keys(defs)) defNames.set(name, uniqueName(name, taken));
    const rewrite = (ref: string): string => {
      if (!ref.startsWith('#')) return ref;
      const tokens = decodeTokens(ref.slice(1));
      if (!tokens) return ref;
      if (tokens[0] === '$defs' && tokens.length >= 2 && defNames.has(tokens[1])) {
        return `#/components/schemas/${escapeToken(defNames.get(tokens[1])!)}${encodeTokens(tokens.slice(2))}`;
      }
      return `#/components/schemas/${escapeToken(main)}${encodeTokens(tokens)}`;
    };
    rewriteRefs(root, rewrite);
    if (isPlainObject(defs)) {
      for (const [name, def] of Object.entries(defs)) {
        rewriteRefs(def, rewrite);
        schemas[defNames.get(name)!] = def;
      }
    }
  }
  const ordered: Record<string, unknown> = { [main]: root, ...schemas, [errors]: VALIDATION_ERRORS };

  const paths: Record<string, unknown> = {};
  for (const [key, operationId] of Object.entries(manifest.operations ?? {})) {
    paths[`/forms/${encodeURIComponent(manifest.id)}/${encodeURIComponent(key)}`] = {
      post: {
        operationId,
        summary: `${manifest.title ?? manifest.id}: ${key}`,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: `#/components/schemas/${escapeToken(main)}` } } },
        },
        responses: {
          '200': { description: 'Accepted' },
          '422': {
            description: 'The submission does not satisfy the contract',
            content: { 'application/json': { schema: { $ref: `#/components/schemas/${escapeToken(errors)}` } } },
          },
        },
      },
    };
  }

  const info: Record<string, unknown> = {
    title: options.title ?? manifest.title ?? manifest.id,
    version: manifest.version,
    'x-formspec': manifest.integrity
      ? { id: manifest.id, version: manifest.version, integrity: manifest.integrity }
      : { id: manifest.id, version: manifest.version },
  };
  if (manifest.description !== undefined) info['description'] = manifest.description;
  const doc: Record<string, unknown> = { openapi: '3.1.0', jsonSchemaDialect: JSON_SCHEMA_2020_12, info };
  if (options.serverUrl !== undefined) doc['servers'] = [{ url: options.serverUrl }];
  doc['paths'] = paths;
  doc['components'] = { schemas: ordered };
  return toFrozenJson(doc) as OpenApiDocument;
}

export interface FromOpenApiResult {
  schema?: JsonSchema;
  diagnostics: Diagnostic[];
}

/**
 * Extracts the JSON request-body schema of one operation as a self-contained 2020-12 schema: referenced
 * `components.schemas` are collected into `$defs` (references rewritten to `#/$defs/…`). Only references inside
 * the document are followed; anything else is reported (`REMOTE_REF_BLOCKED`) and never fetched.
 */
export function fromOpenApi(input: unknown, options: { operationId: string }): FromOpenApiResult {
  const diagnostics: Diagnostic[] = [];
  let frozen: JsonValue | undefined;
  try {
    frozen = toFrozenJson(input);
  } catch (e) {
    diagnostics.push(diag('LIMIT_EXCEEDED', (e as Error).message));
    return { diagnostics };
  }
  if (!isPlainObject(frozen) || typeof frozen['openapi'] !== 'string') {
    diagnostics.push(diag('INVALID_SCHEMA', 'Not an OpenAPI document'));
    return { diagnostics };
  }
  const doc = clone(frozen) as Mutable;
  const version = doc['openapi'] as string;
  if (!version.startsWith('3.1')) {
    diagnostics.push(
      diag(
        'UNSUPPORTED_FEATURE',
        `OpenAPI ${version} schemas are not JSON Schema 2020-12; the result may need manual fixes`,
        '#/openapi',
        'warning',
      ),
    );
  }
  const dialect = doc['jsonSchemaDialect'];
  if (dialect !== undefined && dialect !== JSON_SCHEMA_2020_12 && dialect !== `${JSON_SCHEMA_2020_12}#`) {
    diagnostics.push(diag('UNSUPPORTED_FEATURE', `Only JSON Schema 2020-12 is supported, got ${String(dialect)}`, '#/jsonSchemaDialect'));
  }

  const resolveLocal = (ref: unknown, at: string): unknown => {
    if (typeof ref !== 'string') return undefined;
    if (!ref.startsWith('#')) {
      diagnostics.push(diag('REMOTE_REF_BLOCKED', `Reference ${ref} is outside the document and is never fetched`, at));
      return undefined;
    }
    const tokens = decodeTokens(ref.slice(1));
    let cur: unknown = doc;
    for (const t of tokens ?? []) cur = isPlainObject(cur) && Object.prototype.hasOwnProperty.call(cur, t) ? cur[t] : undefined;
    if (!tokens || cur === undefined) diagnostics.push(diag('UNRESOLVED_REF', `Reference ${ref} does not resolve`, at));
    return tokens ? cur : undefined;
  };

  let found: { op: Mutable; at: string } | undefined;
  const paths = doc['paths'];
  if (isPlainObject(paths)) {
    for (const [path, item] of Object.entries(paths)) {
      if (!isPlainObject(item)) continue;
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (isPlainObject(op) && op['operationId'] === options.operationId) {
          found = { op, at: `#/paths/${escapeToken(path)}/${method}` };
        }
      }
    }
  }
  if (!found) {
    diagnostics.push(diag('UNKNOWN_OPERATION', `Operation "${options.operationId}" is not in the document`));
    return { diagnostics };
  }
  let body: unknown = found.op['requestBody'];
  let bodyAt = `${found.at}/requestBody`;
  for (let hops = 0; isPlainObject(body) && typeof body['$ref'] === 'string' && hops < 8; hops++) {
    bodyAt = `${bodyAt}/$ref`;
    body = resolveLocal(body['$ref'], bodyAt);
  }
  const content = isPlainObject(body) ? body['content'] : undefined;
  const mediaKey = isPlainObject(content)
    ? (Object.keys(content).find((k) => k === 'application/json') ??
      Object.keys(content).find((k) => /^application\/([\w.-]+\+)?json$/.test(k)))
    : undefined;
  const media = mediaKey && isPlainObject(content) ? content[mediaKey] : undefined;
  if (!isPlainObject(media) || media['schema'] === undefined) {
    diagnostics.push(diag('INVALID_SCHEMA', `Operation "${options.operationId}" has no JSON request body schema`, bodyAt));
    return { diagnostics };
  }

  const components = isPlainObject(doc['components']) ? (doc['components'] as Mutable)['schemas'] : undefined;
  const available = isPlainObject(components) ? components : {};
  let root = clone(media['schema']) as unknown;
  // A body that is just a reference to a component becomes that component (its self-references become `#`).
  let rootComponent: string | undefined;
  if (isPlainObject(root) && typeof root['$ref'] === 'string' && Object.keys(root).length === 1) {
    const tokens = root['$ref'].startsWith('#') ? decodeTokens(root['$ref'].slice(1)) : undefined;
    if (tokens && tokens.length === 3 && tokens[0] === 'components' && tokens[1] === 'schemas' && Object.hasOwn(available, tokens[2])) {
      rootComponent = tokens[2];
      root = clone(available[tokens[2]]);
    }
  }

  const defs: Record<string, unknown> = {};
  const queue: string[] = [];
  const rewrite = (ref: string, at: string): string => {
    if (!ref.startsWith('#')) {
      diagnostics.push(diag('REMOTE_REF_BLOCKED', `Reference ${ref} is outside the document and is never fetched`, at));
      return ref;
    }
    const tokens = decodeTokens(ref.slice(1));
    if (tokens && tokens[0] === '$defs') return ref; // the schema's own definitions
    if (!tokens || tokens[0] !== 'components' || tokens[1] !== 'schemas' || tokens.length < 3) {
      diagnostics.push(diag('UNRESOLVED_REF', `Reference ${ref} does not point into components.schemas`, at));
      return ref;
    }
    const name = tokens[2];
    if (!Object.hasOwn(available, name)) {
      diagnostics.push(diag('UNRESOLVED_REF', `Component schema "${name}" does not exist`, at));
      return ref;
    }
    if (name === rootComponent) return `#${encodeTokens(tokens.slice(3))}`;
    if (!(name in defs)) {
      defs[name] = clone(available[name]);
      queue.push(name);
    }
    return `#/$defs/${escapeToken(name)}${encodeTokens(tokens.slice(3))}`;
  };
  rewriteRefs(root, rewrite);
  while (queue.length) {
    const name = queue.shift()!;
    rewriteRefs(defs[name], rewrite);
  }

  if (isPlainObject(root)) {
    const own = isPlainObject(root['$defs']) ? (root['$defs'] as Mutable) : undefined;
    for (const name of Object.keys(defs)) {
      if (own && Object.hasOwn(own, name))
        diagnostics.push(diag('INVALID_SCHEMA', `"$defs/${name}" collides with a collected component`, '#/$defs'));
    }
    if (Object.keys(defs).length) root['$defs'] = { ...(own ?? {}), ...defs };
    root = { $schema: JSON_SCHEMA_2020_12, ...root };
  } else if (Object.keys(defs).length) {
    diagnostics.push(diag('INVALID_SCHEMA', 'A boolean request schema cannot carry $defs'));
  }
  return { schema: toFrozenJson(root) as JsonSchema, diagnostics };
}
