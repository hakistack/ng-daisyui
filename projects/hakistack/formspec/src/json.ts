export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const hasOwn = Object.prototype.hasOwnProperty;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function ownGet(obj: object, key: string): unknown {
  return hasOwn.call(obj, key) ? (obj as Record<string, unknown>)[key] : undefined;
}

export function hasOwnKey(obj: object, key: string): boolean {
  return hasOwn.call(obj, key);
}

/** JSON equality: numbers by value, objects by key set, arrays by position. `undefined` equals only itself. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!hasOwn.call(b, k)) return false;
    if (!jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

/**
 * Copies untrusted input into fresh, frozen, null-prototype-free JSON. Drops functions, symbols and
 * `undefined` members, rejects non-finite numbers and cycles, and never copies `__proto__`.
 */
export function toFrozenJson(value: unknown, maxDepth = 256): JsonValue | undefined {
  const seen = new Set<object>();
  const walk = (v: unknown, depth: number): JsonValue | undefined => {
    if (depth > maxDepth) throw new RangeError(`JSON nesting exceeds ${maxDepth}`);
    if (v === null) return null;
    switch (typeof v) {
      case 'boolean':
      case 'string':
        return v;
      case 'number':
        return Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : undefined;
      case 'object': {
        if (seen.has(v as object)) throw new TypeError('Cyclic value');
        seen.add(v as object);
        let out: JsonValue;
        if (Array.isArray(v)) {
          const arr: JsonValue[] = [];
          for (const item of v) {
            const w = walk(item, depth + 1);
            arr.push(w === undefined ? null : w);
          }
          out = arr;
        } else if (v instanceof Date) {
          out = Number.isNaN(v.getTime()) ? null : v.toISOString();
        } else {
          const obj: JsonObject = {};
          for (const key of Object.keys(v as object)) {
            if (key === '__proto__') continue;
            const w = walk((v as Record<string, unknown>)[key], depth + 1);
            if (w !== undefined) obj[key] = w;
          }
          out = obj;
        }
        seen.delete(v as object);
        return Object.freeze(out) as JsonValue;
      }
      default:
        return undefined;
    }
  };
  return walk(value, 0);
}

/** Deterministic serialization: object keys sorted by code point. Used for hashing and snapshots. */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).sort(compareCodePoints);
  const parts: string[] = [];
  for (const k of keys) {
    const v = (value as Record<string, unknown>)[k];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${canonicalStringify(v)}`);
  }
  return `{${parts.join(',')}}`;
}

/** Orders strings by Unicode code point (UTF-16 `<` differs for astral characters). Matches Rust `str` ordering. */
export function compareCodePoints(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca === cb) continue;
    const surrA = ca >= 0xd800 && ca <= 0xdfff;
    const surrB = cb >= 0xd800 && cb <= 0xdfff;
    if (surrA === surrB) return ca < cb ? -1 : 1;
    return surrA ? 1 : -1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** FNV-1a 64-bit over UTF-8, hex. Not cryptographic: detects accidental contract drift, not tampering. */
export function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    h ^= BigInt(byte);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}
