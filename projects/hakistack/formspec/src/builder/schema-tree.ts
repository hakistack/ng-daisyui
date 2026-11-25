import { hasOwnKey, isPlainObject } from '../json.js';
import { formatPointer, isIndexToken, parsePointer } from '../pointer.js';
import { WILDCARD } from '../plan/types.js';
import { getIn } from './json-edit.js';

/** Where a data location (template pointer) is defined in the data schema JSON. */
export interface FieldLocation {
  /** Data template tokens (`['items', '*', 'qty']`). */
  readonly tokens: readonly string[];
  /** JSON path of the location's schema inside the data schema (`['properties', 'items', 'items', 'properties', 'qty']`). */
  readonly path: readonly string[];
  /** For properties: JSON path of the schema object whose `properties` defines the key. */
  readonly holder?: readonly string[];
  readonly key?: string;
}

export type LocateResult = { loc: FieldLocation; error?: undefined } | { loc?: undefined; error: string };

/** Subschemas that apply to the same data location and may define properties (conditions `if`/`not` excluded). */
const SAME_LOCATION_ARRAYS = ['allOf', 'anyOf', 'oneOf'] as const;
const SAME_LOCATION_SINGLE = ['then', 'else'] as const;

function findHolder(node: unknown, key: string, depth = 0): string[] | undefined {
  if (!isPlainObject(node) || depth > 16) return undefined;
  if (isPlainObject(node['properties']) && hasOwnKey(node['properties'], key)) return [];
  for (const k of SAME_LOCATION_ARRAYS) {
    const list = node[k];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const sub = findHolder(list[i], key, depth + 1);
      if (sub) return [k, String(i), ...sub];
    }
  }
  for (const k of SAME_LOCATION_SINGLE) {
    const sub = findHolder(node[k], key, depth + 1);
    if (sub) return [k, ...sub];
  }
  const deps = node['dependentSchemas'];
  if (isPlainObject(deps)) {
    for (const d of Object.keys(deps)) {
      const sub = findHolder(deps[d], key, depth + 1);
      if (sub) return ['dependentSchemas', d, ...sub];
    }
  }
  return undefined;
}

/**
 * Maps a data template pointer to its definition. `*` follows `items` (or `additionalProperties`), indices follow
 * `prefixItems`, other tokens follow `properties` — first in the schema itself, then in `allOf`/`anyOf`/`oneOf`/
 * `then`/`else`/`dependentSchemas` members. Locations reached only through `$ref` are not editable.
 */
export function locateField(schema: unknown, pointerOrTokens: string | readonly string[]): LocateResult {
  let tokens: readonly string[];
  try {
    tokens = typeof pointerOrTokens === 'string' ? parsePointer(pointerOrTokens) : pointerOrTokens;
  } catch (e) {
    return { error: (e as Error).message };
  }
  let path: string[] = [];
  let holder: string[] | undefined;
  let node = schema;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const here = formatPointer(tokens.slice(0, i)) || '(root)';
    if (!isPlainObject(node)) return { error: `${here} is not an object schema` };
    holder = undefined;
    if (t === WILDCARD) {
      if (node['items'] !== undefined) path = [...path, 'items'];
      else if (node['additionalProperties'] !== undefined && node['additionalProperties'] !== false)
        path = [...path, 'additionalProperties'];
      else return { error: `${here} has no "items" or "additionalProperties" schema for "*"` };
    } else if (isIndexToken(t) && Array.isArray(node['prefixItems']) && Number(t) < node['prefixItems'].length) {
      path = [...path, 'prefixItems', t];
    } else {
      const sub = findHolder(node, t);
      if (!sub) {
        const why = typeof node['$ref'] === 'string' ? ` (locations reached through "$ref" are edited at their definition)` : '';
        return { error: `${formatPointer(tokens.slice(0, i + 1))} is not defined in the data schema${why}` };
      }
      holder = [...path, ...sub];
      path = [...holder, 'properties', t];
    }
    node = getIn(schema, path);
  }
  return { loc: { tokens, path, holder, key: holder ? tokens[tokens.length - 1] : undefined } };
}

/** Wildcard-aware template prefix test: `*` matches an array index on the other side. */
export function coversTokens(prefix: readonly string[], tokens: readonly string[]): boolean {
  if (prefix.length > tokens.length) return false;
  for (let i = 0; i < prefix.length; i++) if (!sameToken(prefix[i], tokens[i])) return false;
  return true;
}

export function sameToken(a: string, b: string): boolean {
  return a === b || (a === WILDCARD && isIndexToken(b)) || (b === WILDCARD && isIndexToken(a));
}
