import { diag, type Diagnostic } from '../diagnostics.js';
import type { JsonSchema, JsonSchemaObject } from '../contracts.js';
import { isPlainObject } from '../json.js';
import { escapeToken, isForbiddenSegment } from '../pointer.js';

export const DEFAULT_BASE_URI = 'https://formspec.invalid/schema.json';

const SINGLE = [
  'items',
  'additionalProperties',
  'unevaluatedProperties',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'unevaluatedItems',
] as const;
const ARRAY = ['prefixItems', 'allOf', 'anyOf', 'oneOf'] as const;
const MAP = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'] as const;

export interface SchemaLocation {
  readonly schema: JsonSchema;
  /** Base URI in effect at this schema (after its own `$id`). */
  readonly base: string;
  /** Document-relative location, `#/properties/a` (or `<uri>#/…` for registered external resources). */
  readonly path: string;
}

/** Calls `fn` for every direct subschema with its keyword path segment(s). */
export function forEachSubschema(schema: JsonSchemaObject, fn: (sub: JsonSchema, segments: string[]) => void): void {
  for (const k of SINGLE) {
    const v = schema[k];
    if (v !== undefined && (typeof v === 'boolean' || isPlainObject(v))) fn(v as JsonSchema, [k]);
  }
  for (const k of ARRAY) {
    const v = schema[k];
    if (Array.isArray(v)) v.forEach((s, i) => (typeof s === 'boolean' || isPlainObject(s)) && fn(s as JsonSchema, [k, String(i)]));
  }
  for (const k of MAP) {
    const v = (schema as Record<string, unknown>)[k];
    if (isPlainObject(v)) {
      for (const name of Object.keys(v)) {
        const s = v[name];
        if (typeof s === 'boolean' || isPlainObject(s)) fn(s as JsonSchema, [k, name]);
      }
    }
  }
}

function stripFragment(uri: string): string {
  const i = uri.indexOf('#');
  return i < 0 ? uri : uri.slice(0, i);
}

/**
 * Index of every schema resource reachable without network access: the root document, its embedded `$id`
 * resources and explicitly registered external resources. Remote references resolve only against registered
 * resources; anything else is reported, never fetched.
 */
export class SchemaIndex {
  private readonly resources = new Map<string, SchemaLocation>();
  private readonly anchors = new Map<string, SchemaLocation>();
  private readonly locations = new WeakMap<object, SchemaLocation>();
  readonly diagnostics: Diagnostic[] = [];
  readonly rootBase: string;

  constructor(
    readonly root: JsonSchema,
    resources: Readonly<Record<string, JsonSchema>> = {},
    maxDepth = 64,
  ) {
    this.rootBase = this.idOf(root, DEFAULT_BASE_URI) ?? DEFAULT_BASE_URI;
    this.walk(root, DEFAULT_BASE_URI, '#', 0, maxDepth);
    for (const uri of Object.keys(resources)) {
      const base = stripFragment(new URL(uri, DEFAULT_BASE_URI).href);
      this.walk(resources[uri], base, `${base}#`, 0, maxDepth);
    }
  }

  private idOf(schema: JsonSchema, base: string): string | undefined {
    const id = isPlainObject(schema) ? schema['$id'] : undefined;
    if (typeof id !== 'string') return undefined;
    try {
      return stripFragment(new URL(id, base).href);
    } catch {
      this.diagnostics.push(diag('INVALID_SCHEMA', `Invalid $id ${JSON.stringify(id)}`));
      return undefined;
    }
  }

  private walk(schema: JsonSchema, parentBase: string, path: string, depth: number, maxDepth: number): void {
    if (depth > maxDepth) {
      this.diagnostics.push(diag('LIMIT_EXCEEDED', `Schema nesting exceeds ${maxDepth}`, path));
      return;
    }
    const base = this.idOf(schema, parentBase) ?? parentBase;
    const loc: SchemaLocation = { schema, base, path };
    if (typeof schema === 'boolean') return;
    this.locations.set(schema, loc);
    if (depth === 0 || schema.$id !== undefined) {
      if (!this.resources.has(base)) this.resources.set(base, loc);
    }
    if (typeof schema.$anchor === 'string') this.anchors.set(`${base}#${schema.$anchor}`, loc);
    if (typeof schema.$dynamicAnchor === 'string' && !this.anchors.has(`${base}#${schema.$dynamicAnchor}`)) {
      this.anchors.set(`${base}#${schema.$dynamicAnchor}`, loc);
    }
    forEachSubschema(schema, (sub, segments) => {
      if (segments.some(isForbiddenSegment)) {
        this.diagnostics.push(diag('FORBIDDEN_PATH', `Forbidden schema key in ${path}`, path));
        return;
      }
      this.walk(sub, base, `${path}/${segments.map(escapeToken).join('/')}`, depth + 1, maxDepth);
    });
  }

  locationOf(schema: JsonSchema): SchemaLocation | undefined {
    return typeof schema === 'boolean' ? undefined : this.locations.get(schema);
  }

  /**
   * Resolves `$ref` / `$dynamicRef` (static approximation: the nearest `$dynamicAnchor` in the target resource;
   * exact dynamic scoping is left to the validator) against `base`.
   */
  resolve(ref: string, base: string, at: string): SchemaLocation | undefined {
    let url: URL;
    try {
      url = new URL(ref, base);
    } catch {
      this.diagnostics.push(diag('UNRESOLVED_REF', `Invalid reference ${JSON.stringify(ref)}`, at));
      return undefined;
    }
    const resourceUri = stripFragment(url.href);
    const resource = this.resources.get(resourceUri);
    if (!resource) {
      const local = resourceUri === stripFragment(DEFAULT_BASE_URI) || resourceUri === this.rootBase;
      this.diagnostics.push(
        local
          ? diag('UNRESOLVED_REF', `Cannot resolve ${ref}`, at)
          : diag('REMOTE_REF_BLOCKED', `Reference ${ref} points outside the document. Register it in "resources" to allow it.`, at),
      );
      return undefined;
    }
    const fragment = decodeURIComponent(url.hash.slice(1));
    if (fragment === '') return resource;
    if (fragment.startsWith('/')) {
      let cur: unknown = resource.schema;
      for (const raw of fragment.slice(1).split('/')) {
        const token = raw.replace(/~1/g, '/').replace(/~0/g, '~');
        if (isForbiddenSegment(token)) {
          this.diagnostics.push(diag('FORBIDDEN_PATH', `Forbidden segment in ${ref}`, at));
          return undefined;
        }
        cur = Array.isArray(cur) ? cur[Number(token)] : isPlainObject(cur) && Object.hasOwn(cur, token) ? cur[token] : undefined;
        if (cur === undefined) break;
      }
      if (cur !== undefined && (typeof cur === 'boolean' || isPlainObject(cur))) {
        const loc = this.locationOf(cur as JsonSchema);
        return loc ?? { schema: cur as JsonSchema, base: resource.base, path: `${resource.path}${fragment}` };
      }
      this.diagnostics.push(diag('UNRESOLVED_REF', `Cannot resolve ${ref}`, at));
      return undefined;
    }
    const anchored = this.anchors.get(`${resourceUri}#${fragment}`);
    if (!anchored) this.diagnostics.push(diag('UNRESOLVED_REF', `Unknown anchor in ${ref}`, at));
    return anchored;
  }
}
