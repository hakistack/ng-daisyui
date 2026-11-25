import { FormspecError } from './diagnostics.js';
import { hasOwnKey, isPlainObject, type JsonValue } from './json.js';

/** RFC 6901 JSON Pointer. `''` is the document root. */
export type Pointer = string;

/** Segments that are never readable or writable through a pointer, whatever the data contains. */
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

export function isForbiddenSegment(token: string): boolean {
  return FORBIDDEN.has(token);
}

export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (pointer.charCodeAt(0) !== 47) {
    throw new FormspecError('INVALID_POINTER', `JSON Pointer must start with "/": ${JSON.stringify(pointer)}`);
  }
  const raw = pointer.slice(1).split('/');
  const out: string[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const seg = raw[i];
    if (/~(?![01])/.test(seg)) {
      throw new FormspecError('INVALID_POINTER', `Invalid escape in JSON Pointer ${JSON.stringify(pointer)}`);
    }
    const token = seg.replace(/~1/g, '/').replace(/~0/g, '~');
    if (FORBIDDEN.has(token)) {
      throw new FormspecError('FORBIDDEN_PATH', `Path segment "${token}" is not allowed (${pointer})`);
    }
    out[i] = token;
  }
  return out;
}

export function escapeToken(token: string | number): string {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

export function formatPointer(tokens: readonly (string | number)[]): Pointer {
  let out = '';
  for (const t of tokens) out += '/' + escapeToken(t);
  return out;
}

const INDEX = /^(0|[1-9][0-9]*)$/;

export function isIndexToken(token: string): boolean {
  return INDEX.test(token);
}

/** Own-property read; never walks prototypes. Returns `undefined` for missing paths. */
export function getAt(root: unknown, tokens: readonly string[]): unknown {
  let cur: unknown = root;
  for (const t of tokens) {
    if (Array.isArray(cur)) {
      if (!INDEX.test(t)) return undefined;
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

export type ContainerKind = 'object' | 'array';

/**
 * Immutable write with structural sharing. Only the containers on the path are copied, and every copy is
 * frozen, so a frozen input tree stays frozen. Missing containers are created with `containerAt(depth)`.
 * `value === undefined` removes the member (array items are spliced out).
 */
export function setAt(
  root: JsonValue | undefined,
  tokens: readonly string[],
  value: JsonValue | undefined,
  containerAt: (depth: number) => ContainerKind,
): JsonValue | undefined {
  if (tokens.length === 0) return value;
  const write = (node: JsonValue | undefined, depth: number): JsonValue => {
    const token = tokens[depth];
    if (FORBIDDEN.has(token)) throw new FormspecError('FORBIDDEN_PATH', `Path segment "${token}" is not allowed`);
    const last = depth === tokens.length - 1;
    let container: JsonValue;
    if (node === undefined || node === null || typeof node !== 'object') {
      container = containerAt(depth) === 'array' ? [] : {};
    } else {
      container = node;
    }
    if (Array.isArray(container)) {
      if (!INDEX.test(token)) throw new FormspecError('INVALID_POINTER', `"${token}" is not an array index`);
      const idx = Number(token);
      if (idx > container.length) throw new FormspecError('INVALID_POINTER', `Index ${idx} is past the end of the array`);
      const copy = container.slice();
      if (last) {
        if (value === undefined) copy.splice(idx, 1);
        else copy[idx] = value;
      } else {
        copy[idx] = write(container[idx], depth + 1);
      }
      return Object.freeze(copy) as JsonValue;
    }
    const obj = container as Record<string, JsonValue>;
    const copy: Record<string, JsonValue> = {};
    for (const k of Object.keys(obj)) copy[k] = obj[k];
    if (last) {
      if (value === undefined) delete copy[token];
      else copy[token] = value;
    } else {
      copy[token] = write(hasOwnKey(obj, token) ? obj[token] : undefined, depth + 1);
    }
    return Object.freeze(copy);
  };
  return write(root, 0);
}

/**
 * Relative JSON Pointer (draft-bhutton-relative-json-pointer): `"<up>"` followed by a JSON Pointer, e.g.
 * `"0"` (the base itself), `"1/price"` (sibling). The `#` key-name form is not supported.
 */
export function resolveRelative(base: readonly string[], relative: string): string[] {
  const m = /^(0|[1-9][0-9]*)(\/.*)?$/.exec(relative);
  if (!m) throw new FormspecError('INVALID_POINTER', `Invalid relative JSON Pointer ${JSON.stringify(relative)}`);
  const up = Number(m[1]);
  if (up > base.length) throw new FormspecError('INVALID_POINTER', `Relative pointer ${relative} climbs above the root`);
  return [...base.slice(0, base.length - up), ...parsePointer(m[2] ?? '')];
}

export function isRelativePointer(ref: string): boolean {
  return ref.length > 0 && ref.charCodeAt(0) >= 48 && ref.charCodeAt(0) <= 57;
}

export function isPrefix(prefix: readonly string[], tokens: readonly string[]): boolean {
  if (prefix.length > tokens.length) return false;
  for (let i = 0; i < prefix.length; i++) if (prefix[i] !== tokens[i]) return false;
  return true;
}
