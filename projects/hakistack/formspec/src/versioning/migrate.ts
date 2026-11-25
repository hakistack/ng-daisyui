import type { JsonType, MigrationOperation } from '../contracts.js';
import { FormspecError } from '../diagnostics.js';
import { canonicalStringify, isPlainObject, toFrozenJson, type JsonValue } from '../json.js';
import { formatPointer, getAt, isForbiddenSegment, isIndexToken, isPrefix, parsePointer, setAt, type ContainerKind } from '../pointer.js';
import { compileForm, resolveNode } from '../plan/compile.js';
import { WILDCARD, type FormPlan, type PlanNode } from '../plan/types.js';
import type { FormSnapshot } from '../session/session.js';
import { cfworkerValidator } from '../validation/cfworker.js';
import type { CompiledSchemaValidator, ValidationIssue } from '../validation/types.js';
import { roundHalfAway } from '../expr/evaluate.js';
import { bindWildcards, parseOperations, type ParsedOperation } from './operations.js';

export type ConversionMode = 'strict' | 'lenient';

export interface MigrateOptions {
  /** Target contract: a compiled plan, or a schema (+ UI schema) to compile. */
  to: FormPlan | { schema: unknown; uiSchema?: unknown };
  /** Default conversion mode for `convert` operations without their own `mode`. Default `strict`. */
  mode?: ConversionMode;
}

export interface MigrationReport {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: readonly { readonly from: string; readonly to: string }[];
  /** `from` / `to` are the values before and after the conversion. */
  readonly converted: readonly { readonly pointer: string; readonly from: JsonValue; readonly to: JsonValue; readonly lossy: boolean }[];
  /** Data that may be lost: lossy conversions and values at locations the target contract does not have (kept in `data`). */
  readonly potentialDataLoss: readonly { readonly pointer: string; readonly reason: string }[];
  /** Steps that were not performed and need a human decision. */
  readonly manualDecisions: readonly { readonly pointer: string; readonly reason: string }[];
  /** JSON Schema validation of the migrated data against the target (formats as annotations; `x-rules` not evaluated). */
  readonly validation: readonly ValidationIssue[];
}

export interface MigrationResult {
  readonly data: JsonValue | null;
  readonly report: MigrationReport;
}

interface MutableReport {
  added: string[];
  removed: string[];
  renamed: { from: string; to: string }[];
  converted: { pointer: string; from: JsonValue; to: JsonValue; lossy: boolean }[];
  potentialDataLoss: { pointer: string; reason: string }[];
  manualDecisions: { pointer: string; reason: string }[];
  validation: ValidationIssue[];
}

function isFormPlan(value: unknown): value is FormPlan {
  return isPlainObject(value) && Array.isArray(value['nodes']) && value['byPointer'] instanceof Map && typeof value['hash'] === 'string';
}

function resolvePlan(to: MigrateOptions['to']): FormPlan {
  const plan = isFormPlan(to) ? to : compileForm({ schema: to.schema, uiSchema: to.uiSchema });
  const error = plan.diagnostics.find((d) => d.severity === 'error');
  if (error) throw new FormspecError(error.code, `The target contract has errors: ${error.message}`, error.at);
  return plan;
}

const validators = new WeakMap<FormPlan, CompiledSchemaValidator>();

function validatorFor(plan: FormPlan): CompiledSchemaValidator {
  let v = validators.get(plan);
  if (!v) {
    v = cfworkerValidator.compile({ schema: plan.schema, resources: plan.resources, formats: { mode: 'annotation' } });
    validators.set(plan, v);
  }
  return v;
}

interface Binding {
  readonly tokens: readonly string[];
  readonly bindings: readonly string[];
}

/** Concrete locations matching a pointer pattern (`*` = every item / member). Literal tokens are followed even when missing. */
function expand(root: JsonValue | undefined, pattern: readonly string[], report: MutableReport): Binding[] {
  const out: Binding[] = [];
  const walk = (node: unknown, i: number, tokens: string[], bindings: string[]) => {
    if (i === pattern.length) {
      out.push({ tokens, bindings });
      return;
    }
    const t = pattern[i];
    if (t !== WILDCARD) {
      walk(getAt(node, [t]), i + 1, [...tokens, t], bindings);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((v, idx) => walk(v, i + 1, [...tokens, String(idx)], [...bindings, String(idx)]));
    } else if (isPlainObject(node)) {
      for (const k of Object.keys(node)) {
        if (isForbiddenSegment(k)) {
          report.manualDecisions.push({
            pointer: formatPointer([...tokens, k]),
            reason: `Member "${k}" cannot be addressed and was skipped`,
          });
          continue;
        }
        walk(node[k], i + 1, [...tokens, k], [...bindings, k]);
      }
    }
  };
  walk(root, 0, [], []);
  return out;
}

/** Why `tokens` cannot be written without overwriting a non-container value, or `undefined` when it can. */
function blockedWrite(root: JsonValue | undefined, tokens: readonly string[]): string | undefined {
  let cur: unknown = root;
  for (let i = 0; i < tokens.length; i++) {
    if (cur === undefined) return undefined;
    const t = tokens[i];
    if (Array.isArray(cur)) {
      if (!isIndexToken(t) || Number(t) > cur.length)
        return `"${t}" is not a valid position in the array at ${formatPointer(tokens.slice(0, i))}`;
      cur = cur[Number(t)];
    } else if (isPlainObject(cur)) {
      cur = Object.prototype.hasOwnProperty.call(cur, t) ? cur[t] : undefined;
    } else {
      return `${formatPointer(tokens.slice(0, i)) || 'The root'} holds a ${typeOf(cur as JsonValue)}, not a container`;
    }
  }
  return undefined;
}

function typeOf(v: JsonValue): JsonType {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v as JsonType;
}

type Conversion = { ok: true; value: JsonValue; lossy: boolean; note?: string } | { ok: false; reason: string };

const JSON_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** Normalized decimal (`digits e exponent`) of a JSON number literal, to compare values without float rounding. */
function decimalKey(text: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!m) return text;
  let digits = (m[2] + (m[3] ?? '')).replace(/^0+/, '');
  let exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  if (digits === '') return '0';
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    exp++;
  }
  return `${m[1]}${digits}e${exp}`;
}

/** Parses a numeric string. `exact` is true when the number represents the text's decimal value exactly. */
function parseNumber(text: string, lenient: boolean): { value: number; exact: boolean } | undefined {
  const source = lenient ? text.trim() : text;
  if (source === '') return undefined;
  const value = Number(source);
  if (!Number.isFinite(value)) return undefined;
  const exact = JSON_NUMBER.test(source) && decimalKey(source) === decimalKey(String(value));
  if (!lenient && !JSON_NUMBER.test(source)) return undefined;
  return { value: Object.is(value, -0) ? 0 : value, exact: exact && source === text };
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', 'on', '1']);
const FALSE_WORDS = new Set(['false', 'no', 'n', 'off', '0', '']);

/** Converts one value. Strict: only lossless steps. Lenient: best effort, lossy steps flagged. */
export function convertValue(value: JsonValue, to: JsonType, mode: ConversionMode): Conversion {
  const from = typeOf(value);
  const lenient = mode === 'lenient';
  if (from === to || (from === 'integer' && to === 'number')) return { ok: true, value, lossy: false };
  const refuse = (why: string): Conversion => ({ ok: false, reason: `Cannot convert ${from} to ${to}: ${why}` });
  if (value === null) return refuse('there is no value to convert');
  switch (to) {
    case 'string':
      if (typeof value === 'number' || typeof value === 'boolean') return { ok: true, value: String(value), lossy: false };
      if (lenient) return { ok: true, value: canonicalStringify(value), lossy: true, note: 'structured value serialized as JSON text' };
      return refuse('structured values have no lossless string form (use lenient mode)');
    case 'number':
    case 'integer': {
      let n: number;
      let lossy = false;
      if (typeof value === 'string') {
        const parsed = parseNumber(value, lenient);
        if (!parsed) return refuse(`"${value}" is not a number`);
        if (!parsed.exact && !lenient) return refuse(`"${value}" cannot be represented exactly`);
        n = parsed.value;
        lossy = !parsed.exact;
      } else if (typeof value === 'number') {
        n = value;
      } else if (typeof value === 'boolean') {
        if (!lenient) return refuse('booleans are not numbers (use lenient mode)');
        n = value ? 1 : 0;
      } else {
        return refuse('structured values are not numbers');
      }
      if (to === 'integer' && !Number.isInteger(n)) {
        if (!lenient) return refuse(`${n} is not an integer`);
        n = roundHalfAway(n, 0);
        lossy = true;
      }
      if (to === 'integer' && !Number.isSafeInteger(n) && !lenient) return refuse(`${n} is outside the safe integer range`);
      return { ok: true, value: n, lossy, ...(lossy ? { note: `rounded/parsed to ${n}` } : {}) };
    }
    case 'boolean':
      if (value === 'true' || value === 'false') return { ok: true, value: value === 'true', lossy: false };
      if (value === 0 || value === 1) return { ok: true, value: value === 1, lossy: false };
      if (!lenient) return refuse('only "true"/"false" and 0/1 convert losslessly');
      if (typeof value === 'number') return { ok: true, value: value !== 0, lossy: true, note: 'number collapsed to a boolean' };
      if (typeof value === 'string') {
        const word = value.trim().toLowerCase();
        if (TRUE_WORDS.has(word)) return { ok: true, value: true, lossy: true, note: `"${value}" read as true` };
        if (FALSE_WORDS.has(word)) return { ok: true, value: false, lossy: true, note: `"${value}" read as false` };
      }
      return refuse('no boolean reading');
    case 'null':
      if (!lenient) return refuse('the value would be discarded');
      return { ok: true, value: null, lossy: true, note: 'value discarded' };
    case 'array':
      return { ok: true, value: Object.freeze([value]) as JsonValue, lossy: false };
    case 'object':
      return refuse('there is no general conversion to an object');
  }
}

/**
 * Applies declared migration operations to data, in order, and validates the result against the target.
 * Never mutates the input. Data at locations the target does not have is kept and reported in
 * `potentialDataLoss`; operations that would overwrite or discard values are skipped and reported in
 * `manualDecisions`. Throws `FormspecError` for malformed operations (forbidden or invalid pointers) and for a
 * target contract with compile errors.
 */
export function migrateData(data: unknown, operations: readonly MigrationOperation[], options: MigrateOptions): MigrationResult {
  const parsed = parseOperations(operations);
  const plan = resolvePlan(options.to);
  const result = applyOperations(data, parsed, plan, options.mode ?? 'strict');
  return { data: result.data, report: freezeReport(result.report) };
}

function applyOperations(
  data: unknown,
  operations: readonly ParsedOperation[],
  plan: FormPlan,
  defaultMode: ConversionMode,
): { data: JsonValue | null; report: MutableReport } {
  const report: MutableReport = {
    added: [],
    removed: [],
    renamed: [],
    converted: [],
    potentialDataLoss: [],
    manualDecisions: [],
    validation: [],
  };
  let root = toFrozenJson(data, plan.limits.maxDataDepth);
  const containerFor =
    (tokens: readonly string[]) =>
    (depth: number): ContainerKind => {
      const node = plan.nodes.length ? resolveNode(plan.nodes, tokens.slice(0, depth)) : undefined;
      if (node !== undefined) {
        const kind = plan.nodes[node].kind;
        if (kind === 'array') return 'array';
        if (kind === 'object') return 'object';
      }
      return 'object';
    };
  const write = (tokens: readonly string[], value: JsonValue | undefined) => {
    root = setAt(root, tokens, value, containerFor(tokens));
  };

  for (const p of operations) {
    const op = p.op;
    switch (op.op) {
      case 'rename':
      case 'move': {
        const matches = expand(root, p.from, report).filter((b) => getAt(root, b.tokens) !== undefined);
        for (const b of matches.reverse()) {
          const from = formatPointer(b.tokens);
          const toTokens = bindWildcards(p.to, b.bindings);
          const to = formatPointer(toTokens);
          if (getAt(root, toTokens) !== undefined) {
            report.manualDecisions.push({ pointer: from, reason: `${op.op} to ${to} skipped: the target already has a value` });
            continue;
          }
          const blocked = blockedWrite(root, toTokens);
          if (blocked) {
            report.manualDecisions.push({ pointer: from, reason: `${op.op} to ${to} skipped: ${blocked}` });
            continue;
          }
          const value = getAt(root, b.tokens) as JsonValue;
          const before = root;
          try {
            write(b.tokens, undefined);
            write(toTokens, value);
            report.renamed.push({ from, to });
          } catch (e) {
            root = before;
            report.manualDecisions.push({ pointer: from, reason: `${op.op} to ${to} failed: ${(e as Error).message}` });
          }
        }
        break;
      }
      case 'remove': {
        const matches = expand(root, p.from, report).filter((b) => getAt(root, b.tokens) !== undefined);
        for (const b of matches.reverse()) {
          write(b.tokens, undefined);
          report.removed.push(formatPointer(b.tokens));
        }
        break;
      }
      case 'add': {
        const last = p.from[p.from.length - 1];
        for (const b of expand(root, p.from.slice(0, -1), report)) {
          const tokens = [...b.tokens, last];
          const pointer = formatPointer(tokens);
          if (getAt(root, tokens) !== undefined) continue;
          const node = plan.nodes.length ? resolveNode(plan.nodes, tokens) : undefined;
          const value = op.value ?? (node !== undefined ? plan.nodes[node].defaultValue : undefined);
          if (value === undefined) {
            if (node !== undefined && plan.nodes[node].requiredStatic) {
              report.manualDecisions.push({ pointer, reason: 'Required location added without a value or schema default' });
            }
            continue;
          }
          const blocked = blockedWrite(root, tokens);
          if (blocked) {
            report.manualDecisions.push({ pointer, reason: `add skipped: ${blocked}` });
            continue;
          }
          try {
            write(tokens, toFrozenJson(value) ?? null);
            report.added.push(pointer);
          } catch (e) {
            report.manualDecisions.push({ pointer, reason: `add failed: ${(e as Error).message}` });
          }
        }
        break;
      }
      case 'convert': {
        const mode = op.mode ?? defaultMode;
        for (const b of expand(root, p.from, report)) {
          const current = getAt(root, b.tokens) as JsonValue | undefined;
          if (current === undefined) continue;
          const pointer = formatPointer(b.tokens);
          const c = convertValue(current, op.to, mode);
          if (!c.ok) {
            report.manualDecisions.push({ pointer, reason: `${c.reason} (${mode})` });
            continue;
          }
          if (c.value === current) continue;
          write(b.tokens, c.value);
          report.converted.push({ pointer, from: current, to: c.value, lossy: c.lossy });
          if (c.lossy)
            report.potentialDataLoss.push({ pointer, reason: `Lossy conversion to ${op.to}: ${c.note ?? 'precision or form lost'}` });
        }
        break;
      }
    }
  }

  if (plan.nodes.length) scanUnknown(root, plan.nodes, report);
  const out = root ?? null;
  report.validation.push(...validatorFor(plan).validate(out));
  return { data: out, report };
}

/** Reports the top-most data locations the target plan has no node for. */
function scanUnknown(root: JsonValue | undefined, nodes: readonly PlanNode[], report: MutableReport): void {
  const nodeAt = (id: number) => {
    const n = nodes[id];
    return n.recursiveOf !== undefined ? nodes[n.recursiveOf] : n;
  };
  const visit = (value: unknown, tokens: string[], id: number) => {
    const node = nodeAt(id);
    if (isPlainObject(value)) {
      if (node.children.size === 0 && node.wildcardChild === undefined) return;
      for (const k of Object.keys(value)) {
        const child = node.children.get(k) ?? node.wildcardChild;
        const path = [...tokens, k];
        if (child === undefined)
          report.potentialDataLoss.push({ pointer: formatPointer(path), reason: 'The target contract has no such location' });
        else visit(value[k], path, child);
      }
    } else if (Array.isArray(value)) {
      if (node.prefixItems.length === 0 && node.wildcardChild === undefined) return;
      value.forEach((item, i) => {
        const child = node.prefixItems[i] ?? node.wildcardChild;
        const path = [...tokens, String(i)];
        if (child === undefined)
          report.potentialDataLoss.push({ pointer: formatPointer(path), reason: 'The target contract has no such location' });
        else visit(item, path, child);
      });
    }
  };
  visit(root, [], 0);
}

function freezeReport(r: MutableReport): MigrationReport {
  return Object.freeze({
    added: Object.freeze(r.added),
    removed: Object.freeze(r.removed),
    renamed: Object.freeze(r.renamed.map((x) => Object.freeze(x))),
    converted: Object.freeze(r.converted.map((x) => Object.freeze(x))),
    potentialDataLoss: Object.freeze(r.potentialDataLoss.map((x) => Object.freeze(x))),
    manualDecisions: Object.freeze(r.manualDecisions.map((x) => Object.freeze(x))),
    validation: Object.freeze(r.validation),
  });
}

export interface SnapshotMigrationResult {
  readonly snapshot: FormSnapshot;
  /** Report for `snapshot.data` (`initial` is migrated with the same operations). */
  readonly report: MigrationReport;
}

/**
 * Migrates a session snapshot to another contract: `data` and `initial` go through `migrateData`, `touched`
 * pointers follow the renames and keep only locations of the target. `toPlanHash` must be the target plan's
 * hash (guards against migrating to a different contract than intended).
 */
export function migrateSnapshot(
  snapshot: FormSnapshot,
  operations: readonly MigrationOperation[],
  options: MigrateOptions & { toPlanHash: string },
): SnapshotMigrationResult {
  if (!isPlainObject(snapshot) || snapshot.format !== 'formspec-session/1') {
    throw new FormspecError('INVALID_SNAPSHOT', 'Not a formspec session snapshot');
  }
  const parsed = parseOperations(operations);
  const plan = resolvePlan(options.to);
  if (plan.hash !== options.toPlanHash) {
    throw new FormspecError('INVALID_SNAPSHOT', `Target plan hash ${plan.hash} does not match the expected ${options.toPlanHash}`);
  }
  const mode = options.mode ?? 'strict';
  const data = applyOperations(snapshot.data, parsed, plan, mode);
  const initial = applyOperations(snapshot.initial, parsed, plan, mode);

  const renames = data.report.renamed.map((r) => ({ from: parsePointer(r.from), to: parsePointer(r.to) }));
  const removed = data.report.removed.map((r) => parsePointer(r));
  const touched = new Set<string>();
  for (const pointer of Array.isArray(snapshot.touched) ? snapshot.touched : []) {
    let tokens: string[];
    try {
      tokens = parsePointer(pointer);
    } catch {
      continue;
    }
    if (removed.some((r) => isPrefix(r, tokens))) continue;
    for (const r of renames) if (isPrefix(r.from, tokens)) tokens = [...r.to, ...tokens.slice(r.from.length)];
    if (plan.nodes.length && resolveNode(plan.nodes, tokens) !== undefined) touched.add(formatPointer(tokens));
  }
  const next: FormSnapshot = Object.freeze({
    format: 'formspec-session/1',
    planHash: plan.hash,
    data: data.data,
    initial: initial.data,
    touched: Object.freeze([...touched].sort()),
  });
  return { snapshot: next, report: freezeReport(data.report) };
}
