import type { FormManifest, JsonType, MigrationOperation } from '../contracts.js';
import type { Diagnostic } from '../diagnostics.js';
import { canonicalStringify, isPlainObject, jsonEqual, type JsonValue } from '../json.js';
import { formatPointer } from '../pointer.js';
import { compileForm } from '../plan/compile.js';
import type { FormPlan, PlanNode, PlanUiElement } from '../plan/types.js';
import { checkOperations, mapLocation, type ParsedOperation } from './operations.js';

/** One side of a diff: a manifest, or a bare schema (+ UI schema). */
export type ContractSide = FormManifest | { schema: unknown; uiSchema?: unknown };

export type ContractChangeKind =
  | 'added'
  | 'removed'
  | 'renamed'
  | 'type-changed'
  | 'required-changed'
  | 'constraint-changed'
  | 'computed-changed'
  | 'rule-changed'
  | 'ui-rule-changed';

export interface ContractChange {
  readonly kind: ContractChangeKind;
  /** Template pointer in the target contract (in the source contract for `removed`). */
  readonly pointer: string;
  readonly from?: unknown;
  readonly to?: unknown;
  /** Keyword (constraints) or rule id (`rule-changed`). */
  readonly keyword?: string;
  readonly breaking: boolean;
  /** The change is covered by an operation declared in `to.migratesFrom`. */
  readonly declared?: boolean;
  readonly reason: string;
}

export interface ContractDiff {
  readonly changes: readonly ContractChange[];
  readonly breaking: boolean;
  readonly summary: { readonly added: number; readonly removed: number; readonly renamed: number; readonly changed: number };
  /** Compile diagnostics of both sides (the diff is still computed on a best-effort basis). */
  readonly diagnostics: readonly Diagnostic[];
}

/** Summary attached to `added` (`to`) and `removed` (`from`) changes. */
export interface LocationSummary {
  readonly types: readonly JsonType[];
  readonly title?: string;
  readonly required: boolean;
}

export interface RenameSuggestion {
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  /** Operation to declare in `migratesFrom.operations` if the suggestion is right. Never applied automatically. */
  readonly operation: MigrationOperation;
}

function isManifest(side: ContractSide): side is FormManifest {
  return isPlainObject(side) && (side as Record<string, unknown>)['formspec'] === '1';
}

function compileSide(side: ContractSide): FormPlan {
  return compileForm({ schema: side.schema, uiSchema: side.uiSchema });
}

const LOWER_BOUNDS = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties'] as const;
const UPPER_BOUNDS = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties'] as const;

function summary(n: PlanNode): LocationSummary {
  return n.title === undefined
    ? { types: n.types, required: n.requiredStatic }
    : { types: n.types, title: n.title, required: n.requiredStatic };
}

function accepts(types: readonly JsonType[], t: JsonType): boolean {
  return types.length === 0 || types.includes(t) || (t === 'integer' && types.includes('number'));
}

/**
 * Semantic diff of two contracts by plan template pointer.
 *
 * A change is **breaking** when data or requests valid under `from` may be rejected by `to`, or when their
 * values are no longer understood at the same location (migration needed). Declared migration operations make
 * a change *migratable* (`declared: true`), not non-breaking. Rules:
 * - removed location, rename/move: breaking. Added location: breaking only when statically required under a
 *   parent that already existed.
 * - type changed: breaking unless every old type is still accepted (`integer` is accepted by `number`).
 * - newly required: breaking. Lower bounds raised / upper bounds lowered / bound added: breaking (relaxing is not).
 *   `pattern`, `const`, `format` added or changed: breaking (patterns are not compared; formats may be asserted).
 *   `enum` added or values removed: breaking. `multipleOf` added, or changed to a value the old one is not a
 *   multiple of: breaking. `uniqueItems` / `readOnly` turned on: breaking.
 * - a writable location becoming computed: breaking (clients can no longer write it). A computed location
 *   becoming writable, or a changed formula: not breaking (stored values remain valid).
 * - data rule (`x-rules`) added or its assertion/condition/path changed: breaking; removed or message-only: not.
 * - UI rule changes: never breaking (UI rules do not affect data validity).
 */
export function diffContracts(from: ContractSide, to: ContractSide): ContractDiff {
  const a = compileSide(from);
  const b = compileSide(to);
  const declared: ParsedOperation[] =
    isManifest(to) && to.migratesFrom ? checkOperations(to.migratesFrom.operations, '#/migratesFrom/operations').operations : [];
  const changes: ContractChange[] = [];
  const push = (c: ContractChange) => changes.push(c);

  // Matching: every old node maps through the declared operations to a pointer in the new plan.
  const target = new Map<number, number>();
  const matchedNew = new Set<number>();
  const removedByOp = new Set<number>();
  for (const n of a.nodes) {
    const mapped = mapLocation(n.template, declared);
    if (!mapped) {
      removedByOp.add(n.id);
      continue;
    }
    const id = b.byPointer.get(formatPointer(mapped));
    if (id === undefined || matchedNew.has(id)) continue;
    target.set(n.id, id);
    matchedNew.add(id);
  }

  for (const n of a.nodes) {
    const m = target.get(n.id);
    const parentMatched = n.parent < 0 || target.has(n.parent);
    if (m === undefined) {
      // Report only the top-most removed location.
      if (!parentMatched) continue;
      const byOp = removedByOp.has(n.id);
      push({
        kind: 'removed',
        pointer: n.pointer,
        from: summary(n),
        breaking: true,
        ...(byOp ? { declared: true } : {}),
        reason: byOp ? 'Removed by a declared migration operation' : 'Location no longer exists; stored values would be lost',
      });
      continue;
    }
    const nb = b.nodes[m];
    const parentTarget = n.parent < 0 ? undefined : target.get(n.parent);
    const carried = parentTarget !== undefined && `${b.nodes[parentTarget].pointer}/${escape(n.key)}` === nb.pointer;
    if (n.parent >= 0 && !carried) {
      push({
        kind: 'renamed',
        pointer: nb.pointer,
        from: n.pointer,
        to: nb.pointer,
        breaking: true,
        declared: true,
        reason: 'Renamed/moved by a declared migration operation; data written against the old contract needs migration',
      });
    }
    compareNodes(n, nb, push);
  }

  for (const n of b.nodes) {
    if (matchedNew.has(n.id)) continue;
    const parentMatched = n.parent < 0 || matchedNew.has(n.parent);
    if (!parentMatched) continue;
    const breaking = n.requiredStatic && n.parent >= 0 && n.computed === undefined;
    push({
      kind: 'added',
      pointer: n.pointer,
      to: summary(n),
      breaking,
      reason: breaking ? 'New statically required location; existing data lacks it' : 'New optional location',
    });
  }

  compareRules(a, b, target, push);
  compareUiRules(a, b, target, push);

  const count = (k: ContractChangeKind) => changes.filter((c) => c.kind === k).length;
  return {
    changes,
    breaking: changes.some((c) => c.breaking),
    summary: {
      added: count('added'),
      removed: count('removed'),
      renamed: count('renamed'),
      changed: changes.length - count('added') - count('removed') - count('renamed'),
    },
    diagnostics: [...a.diagnostics, ...b.diagnostics],
  };
}

function escape(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function compareNodes(a: PlanNode, b: PlanNode, push: (c: ContractChange) => void): void {
  const pointer = b.pointer;
  if (!jsonEqual([...a.types].sort(), [...b.types].sort())) {
    const narrowed = a.types.length === 0 ? b.types.length > 0 : a.types.some((t) => !accepts(b.types, t));
    push({
      kind: 'type-changed',
      pointer,
      from: a.types,
      to: b.types,
      breaking: narrowed,
      reason: narrowed ? 'Some previously valid types are no longer accepted' : 'Type widened',
    });
  }
  if (a.requiredStatic !== b.requiredStatic) {
    push({
      kind: 'required-changed',
      pointer,
      from: a.requiredStatic,
      to: b.requiredStatic,
      breaking: b.requiredStatic,
      reason: b.requiredStatic ? 'Now required; existing data may lack it' : 'No longer required',
    });
  }
  const sa = a.schema as Record<string, unknown>;
  const sb = b.schema as Record<string, unknown>;
  const constraint = (keyword: string, breaking: boolean, reason: string) =>
    push({ kind: 'constraint-changed', pointer, keyword, from: sa[keyword], to: sb[keyword], breaking, reason });

  for (const k of LOWER_BOUNDS) {
    const x = sa[k];
    const y = sb[k];
    if (jsonEqual(x, y)) continue;
    const tightened = typeof y === 'number' && (typeof x !== 'number' || y > x);
    constraint(k, tightened, tightened ? 'Lower bound added or raised' : 'Lower bound relaxed');
  }
  for (const k of UPPER_BOUNDS) {
    const x = sa[k];
    const y = sb[k];
    if (jsonEqual(x, y)) continue;
    const tightened = typeof y === 'number' && (typeof x !== 'number' || y < x);
    constraint(k, tightened, tightened ? 'Upper bound added or lowered' : 'Upper bound relaxed');
  }
  for (const k of ['pattern', 'const', 'format'] as const) {
    if (jsonEqual(sa[k], sb[k])) continue;
    const added = sb[k] !== undefined;
    constraint(k, added, added ? `"${k}" added or changed; previously valid values may fail` : `"${k}" removed`);
  }
  if (!jsonEqual(sa['enum'], sb['enum'])) {
    const x = Array.isArray(sa['enum']) ? (sa['enum'] as JsonValue[]) : undefined;
    const y = Array.isArray(sb['enum']) ? (sb['enum'] as JsonValue[]) : undefined;
    if (!y) constraint('enum', false, 'Enumeration removed');
    else if (!x) constraint('enum', true, 'Enumeration added');
    else {
      const removed = x.filter((v) => !y.some((w) => jsonEqual(v, w)));
      if (removed.length) constraint('enum', true, `Enum values removed: ${removed.map((v) => canonicalStringify(v)).join(', ')}`);
      else constraint('enum', false, 'Enum values added or reordered');
    }
  }
  if (!jsonEqual(sa['multipleOf'], sb['multipleOf'])) {
    const x = sa['multipleOf'];
    const y = sb['multipleOf'];
    const relaxed = typeof y !== 'number' || (typeof x === 'number' && Number.isInteger(x / y));
    constraint('multipleOf', !relaxed, relaxed ? '"multipleOf" relaxed' : '"multipleOf" added or tightened');
  }
  for (const k of ['uniqueItems', 'readOnly'] as const) {
    const x = sa[k] === true;
    const y = sb[k] === true;
    if (x === y) continue;
    constraint(k, y, y ? `"${k}" turned on` : `"${k}" turned off`);
  }
  const ca = sa['x-computed'];
  const cb = sb['x-computed'];
  if (!jsonEqual(ca, cb)) {
    if (ca === undefined) {
      push({ kind: 'computed-changed', pointer, to: cb, breaking: true, reason: 'Location became computed; it is no longer writable' });
    } else if (cb === undefined) {
      push({
        kind: 'computed-changed',
        pointer,
        from: ca,
        breaking: false,
        reason: 'Location is no longer computed; values become editable',
      });
    } else {
      push({ kind: 'computed-changed', pointer, from: ca, to: cb, breaking: false, reason: 'Formula changed; derived values may differ' });
    }
  }
}

type RuleShape = { id: string; assert: unknown; message: string; path: string; when?: unknown };

function rulesByOwner(plan: FormPlan): Map<number, Map<string, RuleShape>> {
  const out = new Map<number, Map<string, RuleShape>>();
  for (const d of plan.derivations) {
    if (d.kind !== 'assert' || !d.rule) continue;
    const { id, assert, message, path, when } = d.rule;
    const map = out.get(d.owner) ?? new Map<string, RuleShape>();
    map.set(id, when === undefined ? { id, assert, message, path } : { id, assert, message, path, when });
    out.set(d.owner, map);
  }
  return out;
}

function compareRules(a: FormPlan, b: FormPlan, target: ReadonlyMap<number, number>, push: (c: ContractChange) => void): void {
  const ra = rulesByOwner(a);
  const rb = rulesByOwner(b);
  const seenNew = new Set<number>();
  for (const [owner, rules] of ra) {
    const m = target.get(owner);
    if (m === undefined) continue; // the owner's removal is already reported
    seenNew.add(m);
    const next = rb.get(m) ?? new Map<string, RuleShape>();
    const pointer = b.nodes[m].pointer;
    for (const [id, rule] of rules) {
      const other = next.get(id);
      if (!other) {
        push({ kind: 'rule-changed', pointer, keyword: id, from: rule, breaking: false, reason: `Data rule "${id}" removed` });
      } else if (!jsonEqual({ ...rule, message: '' }, { ...other, message: '' })) {
        push({ kind: 'rule-changed', pointer, keyword: id, from: rule, to: other, breaking: true, reason: `Data rule "${id}" changed` });
      } else if (rule.message !== other.message) {
        push({
          kind: 'rule-changed',
          pointer,
          keyword: id,
          from: rule,
          to: other,
          breaking: false,
          reason: `Message of rule "${id}" changed`,
        });
      }
    }
    for (const [id, rule] of next) {
      if (!rules.has(id)) {
        push({ kind: 'rule-changed', pointer, keyword: id, to: rule, breaking: true, reason: `Data rule "${id}" added` });
      }
    }
  }
  for (const [owner, rules] of rb) {
    if (seenNew.has(owner)) continue;
    const pointer = b.nodes[owner].pointer;
    for (const [id, rule] of rules) {
      push({ kind: 'rule-changed', pointer, keyword: id, to: rule, breaking: true, reason: `Data rule "${id}" added` });
    }
  }
}

function uiRulesByNode(plan: FormPlan): Map<number, unknown[]> {
  const out = new Map<number, unknown[]>();
  const visit = (el: PlanUiElement) => {
    if (el.type === 'Control' && el.node !== undefined) {
      const src = el.source as unknown as Record<string, unknown>;
      const list = out.get(el.node) ?? [];
      if (src['rule'] !== undefined) list.push(src['rule']);
      if (Array.isArray(src['rules'])) list.push(...src['rules']);
      out.set(el.node, list);
    }
    for (const child of el.elements) visit(child);
    if (el.detail) visit(el.detail);
  };
  visit(plan.ui);
  return out;
}

function compareUiRules(a: FormPlan, b: FormPlan, target: ReadonlyMap<number, number>, push: (c: ContractChange) => void): void {
  const ua = uiRulesByNode(a);
  const ub = uiRulesByNode(b);
  for (const [node, rules] of ua) {
    const m = target.get(node);
    if (m === undefined) continue;
    const next = ub.get(m) ?? [];
    if (canonicalStringify(rules) !== canonicalStringify(next)) {
      push({
        kind: 'ui-rule-changed',
        pointer: b.nodes[m].pointer,
        from: rules,
        to: next,
        breaking: false,
        reason: 'UI rules of the control changed',
      });
    }
  }
  const reverse = new Map<number, number>();
  for (const [o, n] of target) reverse.set(n, o);
  for (const [node, rules] of ub) {
    const o = reverse.get(node);
    // Unmatched new locations are reported as added; matched ones with old rules were compared above.
    if (o === undefined || ua.has(o) || rules.length === 0) continue;
    push({
      kind: 'ui-rule-changed',
      pointer: b.nodes[node].pointer,
      from: [],
      to: rules,
      breaking: false,
      reason: 'UI rules added to the control',
    });
  }
}

/**
 * Rename candidates: a removed and an added location with the same types and the same title (or the same
 * property name under a different parent). Suggestions only — never applied.
 */
export function suggestRenames(diff: ContractDiff): RenameSuggestion[] {
  const removed = diff.changes.filter((c) => c.kind === 'removed' && !c.declared);
  const added = diff.changes.filter((c) => c.kind === 'added');
  const out: RenameSuggestion[] = [];
  const lastKey = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  for (const r of removed) {
    const rs = r.from as LocationSummary;
    for (const a of added) {
      const as = a.to as LocationSummary;
      if (!jsonEqual([...rs.types].sort(), [...as.types].sort())) continue;
      const sameTitle = rs.title !== undefined && rs.title === as.title;
      const sameKey = lastKey(r.pointer) === lastKey(a.pointer);
      if (!sameTitle && !sameKey) continue;
      const op: MigrationOperation =
        sameKey && !sameTitle ? { op: 'move', from: r.pointer, to: a.pointer } : { op: 'rename', from: r.pointer, to: a.pointer };
      out.push({
        from: r.pointer,
        to: a.pointer,
        reason: sameTitle ? `Same type and title "${rs.title}"` : `Same type and property name "${lastKey(r.pointer)}"`,
        operation: op,
      });
    }
  }
  return out;
}
