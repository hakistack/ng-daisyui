import type { JsonType, MigrationOperation } from '../contracts.js';
import { diag, FormspecError, type Diagnostic } from '../diagnostics.js';
import { isPlainObject } from '../json.js';
import { isPrefix, parsePointer } from '../pointer.js';
import { WILDCARD } from '../plan/types.js';

const JSON_TYPES = new Set<JsonType>(['null', 'boolean', 'object', 'array', 'number', 'integer', 'string']);
const OPS = new Set(['rename', 'move', 'remove', 'add', 'convert']);

/**
 * Migration operations address data with RFC 6901 pointers. The token `*` stands for every array item / object
 * member at that level (the same token plan templates use), so `/items/*\/qty` renames the field in every row.
 * Wildcards in `from` bind, in order, to the wildcards in `to`.
 */
export interface ParsedOperation {
  readonly op: MigrationOperation;
  readonly from: readonly string[];
  /** Target (`rename`/`move`) — for other operations equal to `from`. */
  readonly to: readonly string[];
}

function wildcardCount(tokens: readonly string[]): number {
  return tokens.filter((t) => t === WILDCARD).length;
}

function pointerDiag(value: unknown, at: string, out: Diagnostic[]): string[] | undefined {
  if (typeof value !== 'string') {
    out.push(diag('INVALID_MANIFEST', 'Expected a JSON Pointer string', at));
    return undefined;
  }
  try {
    const tokens = parsePointer(value);
    if (tokens.length === 0) {
      out.push(diag('INVALID_MANIFEST', 'Migration operations cannot target the document root', at));
      return undefined;
    }
    return tokens;
  } catch (e) {
    const err = e as FormspecError;
    out.push(diag(err.code ?? 'INVALID_POINTER', err.message, at));
    return undefined;
  }
}

/** Shape check of one operation. Reports problems; returns the parsed form when valid. */
export function checkOperation(raw: unknown, at: string, out: Diagnostic[]): ParsedOperation | undefined {
  if (!isPlainObject(raw) || typeof raw['op'] !== 'string' || !OPS.has(raw['op'])) {
    out.push(diag('INVALID_MANIFEST', 'A migration operation needs "op": rename | move | remove | add | convert', at));
    return undefined;
  }
  const op = raw['op'];
  const before = out.length;
  if (op === 'rename' || op === 'move') {
    const from = pointerDiag(raw['from'], `${at}/from`, out);
    const to = pointerDiag(raw['to'], `${at}/to`, out);
    if (!from || !to) return undefined;
    if (isPrefix(from, to)) out.push(diag('INVALID_MANIFEST', `"${op}" cannot move a location into itself`, at));
    if (wildcardCount(from) !== wildcardCount(to)) {
      out.push(diag('INVALID_MANIFEST', `"${op}" needs the same number of "*" tokens in "from" and "to"`, at));
    }
    if (out.length > before) return undefined;
    return { op: { op, from: raw['from'] as string, to: raw['to'] as string }, from, to };
  }
  const path = pointerDiag(raw['path'], `${at}/path`, out);
  if (!path) return undefined;
  if (op === 'add') {
    if (path[path.length - 1] === WILDCARD) out.push(diag('INVALID_MANIFEST', '"add" needs a concrete last token, not "*"', at));
    if (out.length > before) return undefined;
    const value = raw['value'];
    const parsed: MigrationOperation =
      value === undefined ? { op, path: raw['path'] as string } : { op, path: raw['path'] as string, value: value as never };
    return { op: parsed, from: path, to: path };
  }
  if (op === 'convert') {
    const to = raw['to'];
    const mode = raw['mode'];
    if (typeof to !== 'string' || !JSON_TYPES.has(to as JsonType)) {
      out.push(diag('INVALID_MANIFEST', '"convert" needs "to": a JSON type name', `${at}/to`));
    }
    if (mode !== undefined && mode !== 'strict' && mode !== 'lenient') {
      out.push(diag('INVALID_MANIFEST', '"mode" must be "strict" or "lenient"', `${at}/mode`));
    }
    if (out.length > before) return undefined;
    const parsed: MigrationOperation =
      mode === undefined
        ? { op, path: raw['path'] as string, to: to as JsonType }
        : { op, path: raw['path'] as string, to: to as JsonType, mode: mode as 'strict' | 'lenient' };
    return { op: parsed, from: path, to: path };
  }
  return { op: { op: 'remove', path: raw['path'] as string }, from: path, to: path };
}

export function checkOperations(raw: unknown, at: string): { operations: ParsedOperation[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  if (!Array.isArray(raw)) {
    diagnostics.push(diag('INVALID_MANIFEST', '"operations" must be an array', at));
    return { operations: [], diagnostics };
  }
  const operations: ParsedOperation[] = [];
  raw.forEach((op, i) => {
    const parsed = checkOperation(op, `${at}/${i}`, diagnostics);
    if (parsed) operations.push(parsed);
  });
  return { operations, diagnostics };
}

/** Parses operations or throws the first problem as a `FormspecError` (API misuse, not author data). */
export function parseOperations(raw: readonly MigrationOperation[]): ParsedOperation[] {
  const { operations, diagnostics } = checkOperations(raw, '#/operations');
  const first = diagnostics.find((d) => d.severity === 'error');
  if (first) throw new FormspecError(first.code, first.message, first.at);
  return operations;
}

/** Substitutes the wildcard bindings of a matched `from` into `to`. */
export function bindWildcards(to: readonly string[], bindings: readonly string[]): string[] {
  let i = 0;
  return to.map((t) => (t === WILDCARD ? bindings[i++] : t));
}

/**
 * Maps a template (or concrete) location through the rename/move/remove operations, in order. Used by the
 * contract diff, where locations are plan templates. Returns `undefined` when an operation removes it.
 */
export function mapLocation(tokens: readonly string[], operations: readonly ParsedOperation[]): string[] | undefined {
  let cur: string[] = [...tokens];
  for (const p of operations) {
    const kind = p.op.op;
    if (kind !== 'rename' && kind !== 'move' && kind !== 'remove') continue;
    if (!isPrefix(p.from, cur)) continue;
    if (kind === 'remove') return undefined;
    cur = [...p.to, ...cur.slice(p.from.length)];
  }
  return cur;
}
