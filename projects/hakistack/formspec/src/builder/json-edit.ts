import { FormspecError } from '../diagnostics.js';
import { hasOwnKey, isPlainObject, type JsonValue } from '../json.js';
import { isForbiddenSegment, isIndexToken } from '../pointer.js';

/**
 * Immutable JSON editing for builder documents. Every function returns a new root that shares every untouched
 * subtree with the input; copies are frozen, so a deep-frozen input stays deep-frozen. Object key order is
 * preserved: replacing a member keeps its position, new members are appended (or inserted at an index).
 */

export type Path = readonly string[];

/** Own-property read along a path of object keys / array indices. */
export function getIn(root: unknown, path: Path): unknown {
  let cur = root;
  for (const t of path) {
    if (Array.isArray(cur)) {
      if (!isIndexToken(t)) return undefined;
      cur = cur[Number(t)];
    } else if (isPlainObject(cur)) {
      if (!hasOwnKey(cur, t)) return undefined;
      cur = cur[t];
    } else {
      return undefined;
    }
  }
  return cur;
}

/** Replaces the value at `path` with `fn(old)`. Missing intermediate members are created as objects. */
export function updateIn(root: unknown, path: Path, fn: (old: unknown) => unknown, depth = 0): unknown {
  if (depth === path.length) return fn(root);
  const key = path[depth];
  if (isForbiddenSegment(key)) throw new FormspecError('FORBIDDEN_PATH', `Path segment "${key}" is not allowed`);
  if (Array.isArray(root)) {
    if (!isIndexToken(key) || Number(key) >= root.length) {
      throw new FormspecError('INVALID_POINTER', `"${key}" is not an index of this array`);
    }
    const i = Number(key);
    const child = updateIn(root[i], path, fn, depth + 1);
    if (child === root[i]) return root;
    const copy = root.slice();
    if (child === undefined) copy.splice(i, 1);
    else copy[i] = child;
    return Object.freeze(copy);
  }
  const obj = root === undefined ? {} : root;
  if (!isPlainObject(obj)) throw new FormspecError('INVALID_POINTER', `Cannot address "${key}" inside a non-object value`);
  const old = hasOwnKey(obj, key) ? obj[key] : undefined;
  const child = updateIn(old, path, fn, depth + 1);
  if (child === old && (root !== undefined || child === undefined)) return root;
  const copy: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) if (k !== key || child !== undefined) copy[k] = k === key ? child : obj[k];
  if (child !== undefined && !hasOwnKey(obj, key)) copy[key] = child;
  return Object.freeze(copy);
}

/** Sets (or, with `undefined`, removes) the member at `path`. */
export function setIn(root: unknown, path: Path, value: unknown): unknown {
  return updateIn(root, path, () => value);
}

/** Inserts `value` into the array at `path` (missing array is created). */
export function insertIn(root: unknown, path: Path, index: number, value: unknown): unknown {
  return updateIn(root, path, (arr) => {
    const list = Array.isArray(arr) ? arr.slice() : [];
    list.splice(clamp(index, 0, list.length), 0, value);
    return Object.freeze(list);
  });
}

/** Rebuilds the object at `path` with `entries` (already ordered). */
function rebuildObject(root: unknown, path: Path, build: (obj: Record<string, unknown>) => [string, unknown][]): unknown {
  return updateIn(root, path, (obj) => {
    if (!isPlainObject(obj)) throw new FormspecError('INVALID_POINTER', 'Expected an object');
    const out: Record<string, unknown> = {};
    for (const [k, v] of build(obj)) out[k] = v;
    return Object.freeze(out);
  });
}

/** Renames a member in place (same position). */
export function renameKeyIn(root: unknown, path: Path, from: string, to: string): unknown {
  return rebuildObject(root, path, (obj) => Object.keys(obj).map((k) => [k === from ? to : k, obj[k]]));
}

/** Inserts (or moves) a member so that it ends up at position `index` among the object's keys. */
export function placeKeyIn(root: unknown, path: Path, key: string, value: unknown, index: number): unknown {
  return rebuildObject(root, path, (obj) => {
    const entries: [string, unknown][] = Object.keys(obj)
      .filter((k) => k !== key)
      .map((k) => [k, obj[k]]);
    entries.splice(clamp(index, 0, entries.length), 0, [key, value]);
    return entries;
  });
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/**
 * Validates caller input as strict JSON and returns a deep-frozen copy. Rejects functions, symbols, bigints,
 * non-finite numbers, non-plain objects, cycles and `__proto__` keys (contracts contain no code). `undefined`
 * object members are dropped, `undefined` array items are rejected.
 */
export function toStrictJson(value: unknown, where = 'value'): { value?: JsonValue; error?: string } {
  const seen = new Set<object>();
  const walk = (v: unknown, at: string): JsonValue => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new TypeError(`${at}: numbers must be finite`);
      return Object.is(v, -0) ? 0 : v;
    }
    if (typeof v !== 'object') throw new TypeError(`${at}: ${typeof v} is not JSON (contracts contain no code)`);
    if (seen.has(v)) throw new TypeError(`${at}: cyclic value`);
    seen.add(v);
    let out: JsonValue;
    if (Array.isArray(v)) {
      out = v.map((item, i) => {
        if (item === undefined) throw new TypeError(`${at}/${i}: undefined is not JSON`);
        return walk(item, `${at}/${i}`);
      });
    } else if (isPlainObject(v)) {
      const obj: Record<string, JsonValue> = {};
      for (const k of Object.keys(v)) {
        if (k === '__proto__') throw new TypeError(`${at}: "__proto__" keys are not allowed`);
        if (v[k] === undefined) continue;
        obj[k] = walk(v[k], `${at}/${k}`);
      }
      out = obj;
    } else {
      throw new TypeError(`${at}: only plain objects and arrays are JSON`);
    }
    seen.delete(v);
    return Object.freeze(out) as JsonValue;
  };
  try {
    return { value: walk(value, where) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Freezes a JSON tree in place (used on trees built by this module from frozen parts). */
export function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

/** Order-sensitive JSON equality (key order matters, unlike `jsonEqual`). */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameJson(a[k], b[k]));
  }
  return false;
}

// ── Patches ──────────────────────────────────────────────────────────────────────────────────

/**
 * One patch operation on a builder document (paths start at the document: `['schema', 'properties', 'a']`).
 * With `value`: replace the member (in place) or append it when missing. Without `value`: remove it.
 */
export interface PatchOp {
  path: string[];
  value?: JsonValue;
}

/**
 * Minimal, exact patch turning `from` into `to`, key order included. Shares structure: identical subtrees are
 * skipped by reference, so diffing two documents that differ in one field is proportional to the edit depth.
 */
export function diffJson(from: unknown, to: unknown, path: string[] = [], ops: PatchOp[] = []): PatchOp[] {
  if (from === to) return ops;
  if (isPlainObject(from) && isPlainObject(to) && objectEditable(from, to)) {
    for (const k of Object.keys(from)) if (!hasOwnKey(to, k)) ops.push({ path: [...path, k] });
    for (const k of Object.keys(from)) if (hasOwnKey(to, k)) diffJson(from[k], to[k], [...path, k], ops);
    for (const k of Object.keys(to)) if (!hasOwnKey(from, k)) ops.push({ path: [...path, k], value: to[k] as JsonValue });
    return ops;
  }
  if (Array.isArray(from) && Array.isArray(to) && from.length === to.length) {
    for (let i = 0; i < from.length; i++) diffJson(from[i], to[i], [...path, String(i)], ops);
    return ops;
  }
  if (sameJson(from, to)) return ops;
  ops.push(to === undefined ? { path } : { path, value: to as JsonValue });
  return ops;
}

/** True when `to`'s key order is reachable from `from` by deleting keys and appending keys. */
function objectEditable(from: Record<string, unknown>, to: Record<string, unknown>): boolean {
  const commonFrom = Object.keys(from).filter((k) => hasOwnKey(to, k));
  const toKeys = Object.keys(to);
  let i = 0;
  for (const k of toKeys) {
    if (hasOwnKey(from, k)) {
      if (commonFrom[i] !== k) return false;
      i++;
    } else if (i < commonFrom.length) {
      return false;
    }
  }
  return true;
}

/** Applies patch operations in order. Throws `FormspecError` on an unusable path. */
export function applyPatch(root: unknown, ops: readonly PatchOp[]): unknown {
  let cur = root;
  for (const op of ops) {
    if (op.path.length === 0) {
      cur = op.value;
      continue;
    }
    const parent = getIn(cur, op.path.slice(0, -1));
    const last = op.path[op.path.length - 1];
    if (op.value === undefined) {
      if (
        Array.isArray(parent) ? !isIndexToken(last) || Number(last) >= parent.length : !isPlainObject(parent) || !hasOwnKey(parent, last)
      ) {
        throw new FormspecError('INVALID_POINTER', `Nothing to remove at /${op.path.join('/')}`);
      }
    } else if (Array.isArray(parent) && (!isIndexToken(last) || Number(last) >= parent.length)) {
      throw new FormspecError('INVALID_POINTER', `"${last}" is not an index of the array at /${op.path.slice(0, -1).join('/')}`);
    } else if (!Array.isArray(parent) && !isPlainObject(parent)) {
      throw new FormspecError('INVALID_POINTER', `No object or array at /${op.path.slice(0, -1).join('/')}`);
    }
    cur = setIn(cur, op.path, op.value);
  }
  return cur;
}
