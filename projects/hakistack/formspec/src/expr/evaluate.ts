import type { DiagnosticCode } from '../diagnostics.js';
import { compareCodePoints, hasOwnKey, isPlainObject, jsonEqual, type JsonValue } from '../json.js';
import type { AggregateOp, CompiledSelector, CompareOp, Node, RefPath } from './ast.js';

/** A deterministic, side-effect-free custom operation. Receives evaluated arguments. */
export type PluginOperation = (args: readonly JsonValue[]) => JsonValue;

/** What an evaluation can see. Implemented by the session (TS kernel) and by tests. */
export interface EvalScope {
  /** Concrete location of the expression owner (computed field or rule host), as pointer tokens. */
  readonly base: readonly string[];
  read(tokens: readonly string[]): unknown;
  /** Concrete locations matching a selector, in document order. */
  select(sel: CompiledSelector, base: readonly string[]): readonly (readonly string[])[];
  plugin(name: string): PluginOperation | undefined;
  report(code: DiagnosticCode, message: string): void;
}

/** Concrete tokens of a reference, or `null` when a relative reference climbs above the document root. */
export function resolveRef(ref: RefPath, base: readonly string[]): readonly string[] | null {
  if (ref.up < 0) return ref.tokens;
  if (ref.up > base.length) return null;
  return ref.up === 0 && ref.tokens.length === 0 ? base : [...base.slice(0, base.length - ref.up), ...ref.tokens];
}

/** JS-independent truthiness shared with the Rust engine: false for null, false, 0, NaN, "" and []. */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function present(v: unknown): boolean {
  return v !== null && v !== undefined && v !== false;
}

function norm(v: unknown): JsonValue {
  return v === undefined ? null : (v as JsonValue);
}

const POW10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

/** Half away from zero, computed identically in TS and Rust (same IEEE-754 operations). */
export function roundHalfAway(x: number, digits: number): number {
  const p = POW10[digits];
  const r = (Math.floor(Math.abs(x) * p + 0.5) / p) * Math.sign(x);
  return r === 0 ? 0 : r;
}

export function compareValues(op: CompareOp, a: unknown, b: unknown): boolean {
  const l = norm(a);
  const r = norm(b);
  switch (op) {
    case '==':
      return jsonEqual(l, r);
    case '!=':
      return !jsonEqual(l, r);
    case 'in':
      return Array.isArray(r) && r.some((item) => jsonEqual(l, item));
    case 'notIn':
      return Array.isArray(r) && !r.some((item) => jsonEqual(l, item));
    case 'contains':
      if (typeof l === 'string' && typeof r === 'string') return l.includes(r);
      if (Array.isArray(l)) return l.some((item) => jsonEqual(item, r));
      return false;
    default: {
      let c: number;
      if (typeof l === 'number' && typeof r === 'number') {
        if (Number.isNaN(l) || Number.isNaN(r)) return false;
        c = l < r ? -1 : l > r ? 1 : 0;
      } else if (typeof l === 'string' && typeof r === 'string') {
        c = compareCodePoints(l, r);
      } else {
        return false;
      }
      return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
    }
  }
}

function toText(v: JsonValue, scope: EvalScope): string {
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  scope.report('TYPE_MISMATCH', 'concat: arrays and objects have no text form');
  return '';
}

function numericArgs(op: string, values: readonly JsonValue[], scope: EvalScope): number[] | null {
  const out: number[] = [];
  for (const v of values) {
    if (v === null) return null;
    if (typeof v !== 'number') {
      scope.report('TYPE_MISMATCH', `${op}: expected numbers, got ${typeof v}`);
      return null;
    }
    out.push(v);
  }
  return out;
}

function finite(n: number, op: string, scope: EvalScope): JsonValue {
  if (Number.isFinite(n)) return n === 0 ? 0 : n;
  scope.report('TYPE_MISMATCH', `${op}: result is not a finite number`);
  return null;
}

function aggregate(op: AggregateOp, values: readonly unknown[], predicate: ((i: number) => boolean) | null, scope: EvalScope): JsonValue {
  switch (op) {
    case 'count': {
      let n = 0;
      for (let i = 0; i < values.length; i++) if (predicate ? predicate(i) : present(values[i])) n++;
      return n;
    }
    case 'all':
      for (let i = 0; i < values.length; i++) if (!(predicate ? predicate(i) : truthy(values[i]))) return false;
      return true;
    case 'any':
      for (let i = 0; i < values.length; i++) if (predicate ? predicate(i) : truthy(values[i])) return true;
      return false;
    default: {
      let acc = 0;
      let n = 0;
      let best: number | null = null;
      for (let i = 0; i < values.length; i++) {
        if (predicate && !predicate(i)) continue;
        const v = values[i];
        if (v === null || v === undefined) continue;
        if (typeof v !== 'number') {
          scope.report('TYPE_MISMATCH', `${op}: skipped a ${Array.isArray(v) ? 'array' : typeof v} value`);
          continue;
        }
        n++;
        acc += v;
        if (best === null || (op === 'min' ? v < best : v > best)) best = v;
      }
      if (op === 'sum') return finite(acc, op, scope);
      if (op === 'average') return n === 0 ? null : finite(acc / n, op, scope);
      return best;
    }
  }
}

export function evaluate(node: Node, scope: EvalScope): JsonValue {
  switch (node.k) {
    case 'lit':
      return node.v;
    case 'ref': {
      const tokens = resolveRef(node.ref, scope.base);
      return tokens ? norm(scope.read(tokens)) : null;
    }
    case 'agg': {
      const values = node.args.map((a) => evaluate(a, scope));
      return aggregate(node.op, values, null, scope);
    }
    case 'sel': {
      const locations = scope.select(node.sel, scope.base);
      const values = locations.map((loc) => scope.read(loc));
      const filter = node.sel.filter;
      const predicate = filter ? (i: number) => truthy(evaluate(filter, scopeAt(scope, locations[i]))) : null;
      return aggregate(node.op, values, predicate, scope);
    }
    case 'not':
      return !truthy(evaluate(node.a, scope));
    case 'cmp':
      return compareValues(node.op, evaluate(node.a, scope), evaluate(node.b, scope));
    case 'lookup': {
      let cur: unknown = node.table;
      for (const keyNode of node.keys) {
        const key = evaluate(keyNode, scope);
        if (Array.isArray(cur)) {
          cur = typeof key === 'number' && Number.isInteger(key) && key >= 0 && key < cur.length ? cur[key] : undefined;
        } else if (isPlainObject(cur) && (typeof key === 'string' || typeof key === 'number' || typeof key === 'boolean')) {
          const k = String(key);
          cur = hasOwnKey(cur, k) ? cur[k] : undefined;
        } else {
          cur = undefined;
        }
        if (cur === undefined) break;
      }
      if (cur === undefined) return node.dflt ? evaluate(node.dflt, scope) : null;
      return cur as JsonValue;
    }
    case 'cases':
      for (const b of node.branches) if (truthy(evaluate(b.when, scope))) return evaluate(b.then, scope);
      return node.otherwise ? evaluate(node.otherwise, scope) : null;
    case 'concat':
      return node.args.map((a) => toText(evaluate(a, scope), scope)).join('');
    case 'coalesce':
      for (const a of node.args) {
        const v = evaluate(a, scope);
        if (v !== null) return v;
      }
      return null;
    case 'add':
    case 'mul': {
      const nums = numericArgs(
        node.k,
        node.args.map((a) => evaluate(a, scope)),
        scope,
      );
      if (!nums) return null;
      let acc = node.k === 'add' ? 0 : 1;
      for (const n of nums) acc = node.k === 'add' ? acc + n : acc * n;
      return finite(acc, node.k, scope);
    }
    case 'sub':
    case 'div': {
      const nums = numericArgs(node.k, [evaluate(node.a, scope), evaluate(node.b, scope)], scope);
      if (!nums) return null;
      if (node.k === 'div' && nums[1] === 0) {
        scope.report('DIVISION_BY_ZERO', 'div: division by zero');
        return null;
      }
      return finite(node.k === 'sub' ? nums[0] - nums[1] : nums[0] / nums[1], node.k, scope);
    }
    case 'round': {
      const v = evaluate(node.a, scope);
      if (v === null) return null;
      if (typeof v !== 'number') {
        scope.report('TYPE_MISMATCH', `round: expected a number, got ${typeof v}`);
        return null;
      }
      return finite(roundHalfAway(v, node.digits), 'round', scope);
    }
    case 'plugin': {
      const fn = scope.plugin(node.name);
      if (!fn) {
        scope.report('UNKNOWN_OPERATION', `Plugin operation "x:${node.name}" is not available`);
        return null;
      }
      const args = node.args.map((a) => evaluate(a, scope));
      try {
        const out = fn(args);
        return out === undefined ? null : out;
      } catch (e) {
        scope.report('TYPE_MISMATCH', `x:${node.name} threw: ${(e as Error).message}`);
        return null;
      }
    }
  }
}

function scopeAt(scope: EvalScope, base: readonly string[]): EvalScope {
  return {
    base,
    read: (t) => scope.read(t),
    select: (s, b) => scope.select(s, b),
    plugin: (n) => scope.plugin(n),
    report: (c, m) => scope.report(c, m),
  };
}
