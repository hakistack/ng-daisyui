import { diag, type Diagnostic } from '../diagnostics.js';
import { isPlainObject, type JsonObject, type JsonValue } from '../json.js';
import type { FormspecLimits } from '../limits.js';
import { isForbiddenSegment, isRelativePointer, parsePointer } from '../pointer.js';

/**
 * Expression language (formspec expressions v1). JSON only, no code. A scalar is a literal; an object has
 * exactly one key naming the operation. See SCHEMA_CONTRACT.md §5 for the normative semantics.
 */
export type Expr =
  | null
  | boolean
  | number
  | string
  | { ref: string }
  | { literal: JsonValue }
  | { count: Expr[] | Selector }
  | { sum: Expr[] | Selector }
  | { min: Expr[] | Selector }
  | { max: Expr[] | Selector }
  | { average: Expr[] | Selector }
  | { all: Expr[] | Selector }
  | { any: Expr[] | Selector }
  | { not: Expr }
  | { compare: [Expr, CompareOp, Expr] }
  | { lookup: { table: JsonValue; keys: Expr[]; default?: Expr } }
  | { cases: CaseBranch[] }
  | { concat: Expr[] }
  | { coalesce: Expr[] }
  | { add: Expr[] }
  | { mul: Expr[] }
  | { sub: [Expr, Expr] }
  | { div: [Expr, Expr] }
  | { round: [Expr] | [Expr, number] }
  | { [plugin: `x:${string}`]: Expr[] };

export type CaseBranch = { when: Expr; then: Expr } | { else: Expr };

export type CompareOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'notIn' | 'contains';

/**
 * Selects data locations. Without `where`: the locations matching `path` (wildcards `*` expand over array
 * items). With `where`: every location at or below `path` (default: the whole document) whose schema
 * contains all members of `where` (deep partial match on schema keywords, typically `x-*` annotations).
 */
export interface Selector {
  path?: string;
  where?: JsonObject;
  filter?: Expr;
}

export type AggregateOp = 'count' | 'sum' | 'min' | 'max' | 'average' | 'all' | 'any';

const AGGREGATES: ReadonlySet<string> = new Set<AggregateOp>(['count', 'sum', 'min', 'max', 'average', 'all', 'any']);
const COMPARE_OPS: ReadonlySet<string> = new Set<CompareOp>(['==', '!=', '<', '<=', '>', '>=', 'in', 'notIn', 'contains']);

/** A reference resolved at compile time: absolute (`up === -1`) or relative to the owner location. */
export interface RefPath {
  readonly up: number;
  readonly tokens: readonly string[];
}

export interface CompiledSelector {
  readonly path: RefPath;
  readonly where?: JsonObject;
  readonly filter?: Node;
  /** References inside `filter`, relative to each selected location. */
  readonly filterRefs: readonly RefPath[];
}

export type Node =
  | { readonly k: 'lit'; readonly v: JsonValue }
  | { readonly k: 'ref'; readonly ref: RefPath }
  | { readonly k: 'agg'; readonly op: AggregateOp; readonly args: readonly Node[] }
  | { readonly k: 'sel'; readonly op: AggregateOp; readonly sel: CompiledSelector }
  | { readonly k: 'not'; readonly a: Node }
  | { readonly k: 'cmp'; readonly op: CompareOp; readonly a: Node; readonly b: Node }
  | { readonly k: 'lookup'; readonly table: JsonValue; readonly keys: readonly Node[]; readonly dflt?: Node }
  | { readonly k: 'cases'; readonly branches: readonly { when: Node; then: Node }[]; readonly otherwise?: Node }
  | { readonly k: 'concat' | 'coalesce' | 'add' | 'mul'; readonly args: readonly Node[] }
  | { readonly k: 'sub' | 'div'; readonly a: Node; readonly b: Node }
  | { readonly k: 'round'; readonly a: Node; readonly digits: number }
  | { readonly k: 'plugin'; readonly name: string; readonly args: readonly Node[] };

export interface CompiledExpr {
  readonly root: Node;
  /** Plain references outside selector filters, in source order. */
  readonly refs: readonly RefPath[];
  /** Every selector, in source order. Selectors cannot nest inside a selector filter. */
  readonly selectors: readonly CompiledSelector[];
  readonly plugins: readonly string[];
  readonly nodeCount: number;
}

export interface CompileExprOptions {
  limits: Pick<FormspecLimits, 'maxExpressionNodes' | 'maxExpressionDepth'>;
  /** Names of registered plugin operations (`x:<name>`). Unregistered names are compile errors. */
  pluginOps?: ReadonlySet<string>;
}

export interface CompileExprResult {
  readonly expr?: CompiledExpr;
  readonly diagnostics: readonly Diagnostic[];
}

/** Validates and normalizes an expression. Never throws: problems become diagnostics located at `at`. */
export function compileExpr(input: unknown, at: string, options: CompileExprOptions): CompileExprResult {
  const diagnostics: Diagnostic[] = [];
  const refs: RefPath[] = [];
  const selectors: CompiledSelector[] = [];
  const plugins = new Set<string>();
  let count = 0;
  let failed = false;
  const { maxExpressionNodes, maxExpressionDepth } = options.limits;

  const fail = (message: string, where: string, code: Diagnostic['code'] = 'INVALID_EXPRESSION'): Node => {
    failed = true;
    diagnostics.push(diag(code, message, where));
    return { k: 'lit', v: null };
  };

  const parseRef = (ref: unknown, where: string, allowWildcard: boolean): RefPath | undefined => {
    if (typeof ref !== 'string') {
      fail('A reference must be a string (JSON Pointer or relative JSON Pointer)', where);
      return undefined;
    }
    try {
      let up = -1;
      let pointer = ref;
      if (isRelativePointer(ref)) {
        const m = /^(0|[1-9][0-9]*)(\/.*)?$/.exec(ref);
        if (!m) throw new Error(`Invalid relative JSON Pointer ${JSON.stringify(ref)}`);
        up = Number(m[1]);
        pointer = m[2] ?? '';
      }
      const tokens = parsePointer(pointer);
      if (!allowWildcard && tokens.includes('*')) {
        fail(`Wildcards are only allowed in selector paths (${ref}); use { "sum": { "path": … } } and friends`, where);
        return undefined;
      }
      return { up, tokens };
    } catch (e) {
      fail((e as Error).message, where);
      return undefined;
    }
  };

  const walk = (e: unknown, where: string, depth: number, sink: RefPath[] = refs, inFilter = false): Node => {
    if (++count > maxExpressionNodes) return fail(`Expression exceeds ${maxExpressionNodes} nodes`, where, 'LIMIT_EXCEEDED');
    if (depth > maxExpressionDepth) return fail(`Expression exceeds depth ${maxExpressionDepth}`, where, 'LIMIT_EXCEEDED');
    if (e === null || typeof e === 'boolean' || typeof e === 'string') return { k: 'lit', v: e };
    if (typeof e === 'number') {
      return Number.isFinite(e) ? { k: 'lit', v: Object.is(e, -0) ? 0 : e } : fail('Numbers must be finite', where);
    }
    if (Array.isArray(e)) return fail('Arrays are not expressions; wrap array literals as { "literal": [...] }', where);
    if (!isPlainObject(e)) return fail('Unsupported expression value', where);
    const keys = Object.keys(e);
    if (keys.length !== 1) return fail(`An operation object needs exactly one key, got ${keys.length}`, where);
    const op = keys[0];
    const arg = e[op];
    const here = `${where}/${op}`;

    if (op === 'ref') {
      const ref = parseRef(arg, here, false);
      if (!ref) return { k: 'lit', v: null };
      sink.push(ref);
      return { k: 'ref', ref };
    }
    if (op === 'literal') return { k: 'lit', v: deepFreeze(arg as JsonValue) };
    if (AGGREGATES.has(op)) {
      const agg = op as AggregateOp;
      if (Array.isArray(arg)) return { k: 'agg', op: agg, args: arg.map((a, i) => walk(a, `${here}/${i}`, depth + 1, sink, inFilter)) };
      if (isPlainObject(arg)) {
        if (inFilter) return fail('Selectors cannot be nested inside a selector filter', here, 'UNSUPPORTED_FEATURE');
        const sel = compileSelector(arg, here, depth);
        return sel ? { k: 'sel', op: agg, sel } : { k: 'lit', v: null };
      }
      return fail(`"${op}" takes an array of expressions or a selector object`, here);
    }
    if (op === 'not') return { k: 'not', a: walk(arg, here, depth + 1, sink, inFilter) };
    if (op === 'compare') {
      if (!Array.isArray(arg) || arg.length !== 3 || typeof arg[1] !== 'string' || !COMPARE_OPS.has(arg[1])) {
        return fail(`"compare" takes [left, op, right] with op one of ${[...COMPARE_OPS].join(' ')}`, here);
      }
      return {
        k: 'cmp',
        op: arg[1] as CompareOp,
        a: walk(arg[0], `${here}/0`, depth + 1, sink, inFilter),
        b: walk(arg[2], `${here}/2`, depth + 1, sink, inFilter),
      };
    }
    if (op === 'lookup') {
      if (!isPlainObject(arg) || !Array.isArray(arg['keys']) || !('table' in arg)) {
        return fail('"lookup" takes { table, keys: [...], default? }', here);
      }
      const extra = Object.keys(arg).filter((k) => k !== 'table' && k !== 'keys' && k !== 'default');
      if (extra.length) return fail(`Unknown "lookup" member(s): ${extra.join(', ')}`, here);
      return {
        k: 'lookup',
        table: deepFreeze(arg['table'] as JsonValue),
        keys: (arg['keys'] as unknown[]).map((key, i) => walk(key, `${here}/keys/${i}`, depth + 1, sink, inFilter)),
        dflt: 'default' in arg ? walk(arg['default'], `${here}/default`, depth + 1, sink, inFilter) : undefined,
      };
    }
    if (op === 'cases') {
      if (!Array.isArray(arg) || arg.length === 0)
        return fail('"cases" takes a non-empty array of { when, then } and an optional final { else }', here);
      const branches: { when: Node; then: Node }[] = [];
      let otherwise: Node | undefined;
      for (let i = 0; i < arg.length; i++) {
        const b = arg[i];
        const bw = `${here}/${i}`;
        if (isPlainObject(b) && 'else' in b && Object.keys(b).length === 1) {
          if (i !== arg.length - 1) return fail('{ "else" } must be the last branch', bw);
          otherwise = walk(b['else'], `${bw}/else`, depth + 1, sink, inFilter);
        } else if (isPlainObject(b) && 'when' in b && 'then' in b && Object.keys(b).length === 2) {
          branches.push({
            when: walk(b['when'], `${bw}/when`, depth + 1, sink, inFilter),
            then: walk(b['then'], `${bw}/then`, depth + 1, sink, inFilter),
          });
        } else {
          return fail('Each branch is { when, then } or a final { else }', bw);
        }
      }
      return { k: 'cases', branches, otherwise };
    }
    if (op === 'concat' || op === 'coalesce' || op === 'add' || op === 'mul') {
      if (!Array.isArray(arg)) return fail(`"${op}" takes an array of expressions`, here);
      return { k: op, args: arg.map((a, i) => walk(a, `${here}/${i}`, depth + 1, sink, inFilter)) };
    }
    if (op === 'sub' || op === 'div') {
      if (!Array.isArray(arg) || arg.length !== 2) return fail(`"${op}" takes exactly two expressions`, here);
      return { k: op, a: walk(arg[0], `${here}/0`, depth + 1, sink, inFilter), b: walk(arg[1], `${here}/1`, depth + 1, sink, inFilter) };
    }
    if (op === 'round') {
      if (!Array.isArray(arg) || arg.length < 1 || arg.length > 2) return fail('"round" takes [value] or [value, digits]', here);
      const digits = arg.length === 2 ? arg[1] : 0;
      if (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 15) {
        return fail('"round" digits must be an integer literal between 0 and 15', `${here}/1`);
      }
      return { k: 'round', a: walk(arg[0], `${here}/0`, depth + 1, sink, inFilter), digits };
    }
    if (op.startsWith('x:')) {
      const name = op.slice(2);
      if (!options.pluginOps?.has(name)) {
        return fail(
          `Operation "${op}" is not registered. Plugins must be registered on the runtime explicitly.`,
          here,
          'UNKNOWN_OPERATION',
        );
      }
      if (!Array.isArray(arg)) return fail(`"${op}" takes an array of expressions`, here);
      plugins.add(name);
      return { k: 'plugin', name, args: arg.map((a, i) => walk(a, `${here}/${i}`, depth + 1, sink, inFilter)) };
    }
    return fail(`Unknown operation "${op}"`, here, 'UNKNOWN_OPERATION');
  };

  const compileSelector = (s: Record<string, unknown>, where: string, depth: number): CompiledSelector | undefined => {
    const extra = Object.keys(s).filter((k) => k !== 'path' && k !== 'where' && k !== 'filter');
    if (extra.length) {
      fail(`Unknown selector member(s): ${extra.join(', ')}`, where);
      return undefined;
    }
    if (!('path' in s) && !('where' in s)) {
      fail('A selector needs "path", "where" or both', where);
      return undefined;
    }
    const path = 'path' in s ? parseRef(s['path'], `${where}/path`, true) : { up: -1, tokens: [] };
    if (!path) return undefined;
    if (path.tokens.some(isForbiddenSegment)) {
      fail('Forbidden path segment in selector', `${where}/path`, 'FORBIDDEN_PATH');
      return undefined;
    }
    let whereClause: JsonObject | undefined;
    if ('where' in s) {
      if (!isPlainObject(s['where'])) {
        fail('"where" must be an object of schema keywords', `${where}/where`);
        return undefined;
      }
      whereClause = deepFreeze(s['where'] as JsonObject) as JsonObject;
    }
    const filterRefs: RefPath[] = [];
    const filter = 'filter' in s ? walk(s['filter'], `${where}/filter`, depth + 1, filterRefs, true) : undefined;
    const sel: CompiledSelector = { path, where: whereClause, filter, filterRefs };
    selectors.push(sel);
    return sel;
  };

  const root = walk(input, at, 0);
  if (failed) return { diagnostics };
  return {
    expr: { root, refs, selectors, plugins: [...plugins], nodeCount: count },
    diagnostics,
  };
}

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}
