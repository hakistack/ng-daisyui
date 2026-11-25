import type { HiddenValuePolicy, JsonSchemaObject, RuleEffect } from '../contracts.js';
import { diag, FormspecError, type Diagnostic, type DiagnosticCode } from '../diagnostics.js';
import type { CompiledSelector } from '../expr/ast.js';
import { evaluate, truthy, type EvalScope, type PluginOperation } from '../expr/evaluate.js';
import { canonicalStringify, isPlainObject, jsonEqual, toFrozenJson, type JsonValue } from '../json.js';
import { selectorTargets } from '../plan/compile.js';
import { WILDCARD, type Derivation, type FormPlan, type PlanNode, type PlanUiCondition, type PlanUiElement } from '../plan/types.js';
import { formatPointer, getAt, parsePointer, setAt, type ContainerKind } from '../pointer.js';
import { cfworkerValidator } from '../validation/cfworker.js';
import type {
  CompiledSchemaValidator,
  FormatPolicy,
  SchemaValidatorFactory,
  ValidationIssue,
  ValidationResult,
} from '../validation/types.js';
import { buildOutput, type OutputOptions } from './output.js';

export type EngineMode = 'auto' | 'wasm' | 'typescript';

/** The engine a session actually runs on, and why. Fixed for the session's lifetime. */
export interface EngineInfo {
  readonly mode: 'typescript' | 'wasm';
  readonly requested: EngineMode;
  readonly reason: string;
}

export interface FormspecPlugin {
  readonly name: string;
  readonly version: string;
  /** Expression operations, referenced as `{ "x:<key>": [...] }`. Must be pure and deterministic. */
  readonly operations?: Readonly<Record<string, PluginOperation>>;
  /** Async checks, referenced by `x-checks[].use`. Run on demand, never per keystroke. */
  readonly checks?: Readonly<Record<string, AsyncCheck>>;
}

/**
 * Asynchronous check implementation. Receives the evaluated `args` of the contract entry and an abort signal (timeout,
 * dispose, caller cancellation). `true` / `null` / `undefined` pass; `false` fails with the contract message; a string
 * fails with that message.
 */
export type AsyncCheck = (
  args: readonly JsonValue[],
  context: { readonly signal: AbortSignal },
) => Promise<boolean | string | null | undefined> | boolean | string | null | undefined;

export interface CheckOptions {
  /** Cancels waiting; results that arrive after cancellation are discarded. */
  signal?: AbortSignal;
  /** Only checks whose issue location is one of these pointers or below one of them. */
  pointers?: readonly string[];
}

export interface CheckStatus {
  /** Check instances that apply in the current state. */
  readonly total: number;
  /** With a result for the current argument values. */
  readonly done: number;
  readonly running: number;
}

interface CheckInstance {
  readonly derivation: Derivation;
  readonly pointer: string;
  readonly args: readonly JsonValue[];
  readonly key: string;
}

export interface SessionOptions {
  data?: unknown;
  validator?: SchemaValidatorFactory;
  formats?: FormatPolicy;
  plugins?: readonly FormspecPlugin[];
  /** Fill schema `default`s into missing locations when the session opens (and on `insertItem`). Default `true`. */
  applyDefaults?: boolean;
  /** Form-wide fallback for controls without `options.hiddenValues`. Default `keep`. */
  hiddenValues?: HiddenValuePolicy;
  /** Set by `createFormSession`; sessions built directly run on TypeScript. */
  engine?: EngineInfo;
}

export interface WriteOptions {
  /** Explicitly authorized write to a schema `readOnly` or rule-`READONLY` location. Computed values can never be written. */
  force?: boolean;
}

export interface WriteResult {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  /** Every pointer whose value changed, computed values included. */
  readonly changed: readonly string[];
}

export interface FieldState {
  readonly pointer: string;
  readonly node: number;
  readonly value: JsonValue | undefined;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly readOnly: boolean;
  readonly required: boolean;
  readonly computed: boolean;
  readonly dirty: boolean;
  readonly touched: boolean;
  /** Bound to at least one UI control. */
  readonly presented: boolean;
  readonly issues: readonly ValidationIssue[];
}

export interface SessionChange {
  readonly version: number;
  readonly changed: readonly string[];
  readonly structural: boolean;
  readonly reason: 'write' | 'reset' | 'restore' | 'touch' | 'check';
}

export interface FormSnapshot {
  readonly format: 'formspec-session/1';
  readonly planHash: string;
  readonly data: JsonValue | null;
  readonly initial: JsonValue | null;
  readonly touched: readonly string[];
}

export interface Transaction {
  setValue(pointer: string, value: unknown, options?: WriteOptions): void;
  insertItem(arrayPointer: string, value?: unknown, index?: number): void;
  removeItem(itemPointer: string): void;
  moveItem(arrayPointer: string, from: number, to: number): void;
}

interface Change {
  readonly tokens: readonly string[];
  readonly node: number;
  readonly bindings: readonly string[];
}

interface Located {
  readonly node: number;
  readonly bindings: string[];
}

const MAX_SETTLE_ROUNDS = 8;

/**
 * Compiled validators are stateless, so sessions of the same plan share one per validator factory and format policy
 * (compiling copies and dereferences the whole schema). Held weakly: it goes away with the plan.
 */
const validatorCache = new WeakMap<FormPlan, Map<string, CompiledSchemaValidator>>();

function sharedValidator(plan: FormPlan, factory: SchemaValidatorFactory, formats: FormatPolicy): CompiledSchemaValidator {
  let byKey = validatorCache.get(plan);
  if (!byKey) validatorCache.set(plan, (byKey = new Map()));
  const key = `${factory.id}|${formats.mode === 'assert' ? `assert:${[...(formats.formats ?? ['*'])].sort().join(',')}` : 'annotation'}`;
  let compiled = byKey.get(key);
  if (!compiled) byKey.set(key, (compiled = factory.compile({ schema: plan.schema, resources: plan.resources, formats })));
  return compiled;
}

/**
 * One form instance: canonical data, derived state and lifecycle. Framework-agnostic and synchronous.
 * Canonical data is a frozen tree; every read hands out shared frozen values, never internal mutable state.
 */
export class FormSession {
  readonly engine: EngineInfo;
  private dataRoot: JsonValue | undefined;
  private initial: JsonValue | undefined;
  private readonly touchedSet = new Set<string>();
  private readonly derived = new Map<number, Map<string, unknown>>();
  private readonly runtimeDiagnostics = new Map<string, Diagnostic>();
  private readonly validator: CompiledSchemaValidator;
  private readonly plugins = new Map<string, PluginOperation>();
  private readonly checks = new Map<string, AsyncCheck>();
  private readonly checkResults = new Map<string, { ok: boolean; message: string }>();
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly controllers = new Set<AbortController>();
  private readonly listeners = new Set<(change: SessionChange) => void>();
  private readonly uiParent = new Map<PlanUiElement, PlanUiElement | undefined>();
  private readonly nodeDerivations = new Map<number, Derivation[]>();
  private readonly hiddenDefault: HiddenValuePolicy;
  private readonly applyDefaults: boolean;
  private issuesCache: { version: number; issues: ValidationIssue[] } | null = null;
  private versionCounter = 0;
  private disposed = false;

  constructor(
    readonly plan: FormPlan,
    options: SessionOptions = {},
  ) {
    const errors = plan.diagnostics.filter((d) => d.severity === 'error');
    if (errors.length) {
      throw new FormspecError(errors[0].code, `The form has ${errors.length} error(s); first: ${errors[0].message}`, errors[0].at);
    }
    this.engine = options.engine ?? { mode: 'typescript', requested: 'typescript', reason: 'Session created directly' };
    this.hiddenDefault = options.hiddenValues ?? 'keep';
    this.applyDefaults = options.applyDefaults ?? true;
    for (const plugin of options.plugins ?? []) {
      for (const [name, fn] of Object.entries(plugin.operations ?? {})) {
        if (this.plugins.has(name)) throw new FormspecError('INVALID_SCHEMA', `Plugin operation "x:${name}" is registered twice`);
        this.plugins.set(name, fn);
      }
    }
    for (const plugin of options.plugins ?? []) {
      for (const [name, fn] of Object.entries(plugin.checks ?? {})) {
        if (this.checks.has(name)) throw new FormspecError('INVALID_SCHEMA', `Check "${name}" is registered twice`);
        this.checks.set(name, fn);
      }
    }
    for (const name of plan.pluginChecks) {
      if (!this.checks.has(name)) throw new FormspecError('UNKNOWN_OPERATION', `The plan uses check "${name}" but no plugin provides it`);
    }
    for (const op of plan.pluginOps) {
      if (!this.plugins.has(op))
        throw new FormspecError('UNKNOWN_OPERATION', `The plan was compiled with "x:${op}" but no plugin provides it`);
    }
    this.validator = sharedValidator(plan, options.validator ?? cfworkerValidator, options.formats ?? { mode: 'annotation' });
    this.indexUi(plan.ui, undefined);
    for (const d of plan.derivations) {
      const list = this.nodeDerivations.get(d.owner) ?? [];
      list.push(d);
      this.nodeDerivations.set(d.owner, list);
    }
    this.load(options.data);
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────────

  get version(): number {
    return this.versionCounter;
  }

  /** Canonical (sparse) data. Frozen; safe to hand to UI code. */
  get data(): JsonValue | undefined {
    return this.dataRoot;
  }

  get diagnostics(): readonly Diagnostic[] {
    return [...this.plan.diagnostics, ...this.runtimeDiagnostics.values()];
  }

  get(pointer: string): JsonValue | undefined {
    return getAt(this.dataRoot, parsePointer(pointer)) as JsonValue | undefined;
  }

  get dirty(): boolean {
    return !jsonEqual(this.initial, this.dataRoot);
  }

  isDirty(pointer: string): boolean {
    const t = parsePointer(pointer);
    return !jsonEqual(getAt(this.initial, t), getAt(this.dataRoot, t));
  }

  isTouched(pointer: string): boolean {
    return this.touchedSet.has(pointer);
  }

  field(pointer: string): FieldState {
    this.assertAlive();
    const tokens = parsePointer(pointer);
    const loc = this.locate(tokens);
    if (!loc) throw new FormspecError('UNKNOWN_PATH', `${pointer} is not a location of this form`, pointer);
    const node = this.plan.nodes[loc.node];
    const state = this.presentation(tokens, loc.node);
    return {
      pointer,
      node: loc.node,
      value: getAt(this.dataRoot, tokens) as JsonValue | undefined,
      visible: state.visible,
      enabled: state.enabled,
      readOnly: state.readOnly || this.schemaReadOnly(tokens),
      required: this.isRequired(tokens, node),
      computed: node.computed !== undefined,
      dirty: this.isDirty(pointer),
      touched: this.touchedSet.has(pointer),
      presented: state.presented,
      issues: this.issues().filter((i) => i.pointer === pointer),
    };
  }

  /** Visibility of one UI element instance. `base` is the concrete pointer of the element's data context. */
  elementState(element: PlanUiElement, base: readonly string[]): { visible: boolean; enabled: boolean; readOnly: boolean } {
    let visible = true;
    let enabled = true;
    let readOnly = false;
    for (let el: PlanUiElement | undefined = element; el; el = this.uiParent.get(el)) {
      const ctx = base.slice(0, this.plan.nodes[el.context].template.length);
      const effects = this.effectsOf(el, ctx);
      if (effects.SHOW === false || effects.HIDE === true) visible = false;
      if (effects.ENABLE === false || effects.DISABLE === true) enabled = false;
      if (effects.READONLY === true || effects.WRITABLE === false) readOnly = true;
      if (!visible && !enabled && readOnly) break;
    }
    return { visible, enabled, readOnly };
  }

  /** Concrete instances (pointer tokens) of a template node in the current data. */
  instancesOf(node: number, restriction: readonly string[] = []): string[][] {
    return this.enumerate(node, restriction).map((i) => i.tokens);
  }

  issues(): readonly ValidationIssue[] {
    if (this.issuesCache?.version === this.versionCounter) return this.issuesCache.issues;
    const issues = [
      ...this.validator.validate(this.dataRoot === undefined ? null : this.dataRoot),
      ...this.ruleIssues(),
      ...this.checkIssues(),
    ];
    this.issuesCache = { version: this.versionCounter, issues };
    return issues;
  }

  /** Validates canonical data against the full contract (JSON Schema + `x-rules`). Visibility never relaxes it. */
  validate(): ValidationResult {
    this.assertAlive();
    const issues = this.issues();
    const brokenDerivations = this.plan.derivations.some((d) => d.broken);
    return { valid: issues.length === 0 && !brokenDerivations, issues };
  }

  output(options: OutputOptions = {}): JsonValue | undefined {
    this.assertAlive();
    return buildOutput(this, options);
  }

  /** Locations hidden by rules whose effective policy is `exclude` (used by `output`). */
  excludedPointers(): Set<string> {
    const out = new Set<string>();
    for (const [nodeId, controls] of this.plan.controlsByNode) {
      if (!controls.some((c) => c.hiddenValues === 'exclude' || (c.hiddenValues === 'keep' && this.hiddenDefault === 'exclude'))) continue;
      for (const tokens of this.instancesOf(nodeId)) {
        if (getAt(this.dataRoot, tokens) === undefined) continue;
        if (!this.presentation(tokens, nodeId).visible) out.add(formatPointer(tokens));
      }
    }
    return out;
  }

  subscribe(listener: (change: SessionChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── Writing ─────────────────────────────────────────────────────────────────────────────────

  setValue(pointer: string, value: unknown, options: WriteOptions = {}): WriteResult {
    return this.transaction((tx) => tx.setValue(pointer, value, options));
  }

  /** Several writes, one propagation pass. Keys are pointers. */
  patch(values: Readonly<Record<string, unknown>>, options: WriteOptions = {}): WriteResult {
    return this.transaction((tx) => {
      for (const pointer of Object.keys(values)) tx.setValue(pointer, values[pointer], options);
    });
  }

  insertItem(arrayPointer: string, value?: unknown, index?: number): WriteResult {
    return this.transaction((tx) => tx.insertItem(arrayPointer, value, index));
  }

  removeItem(itemPointer: string): WriteResult {
    return this.transaction((tx) => tx.removeItem(itemPointer));
  }

  moveItem(arrayPointer: string, from: number, to: number): WriteResult {
    return this.transaction((tx) => tx.moveItem(arrayPointer, from, to));
  }

  /**
   * All-or-nothing: if any operation is rejected, data is left untouched and the diagnostics explain why.
   * Derived values are recomputed once, after the last operation.
   */
  transaction(fn: (tx: Transaction) => void): WriteResult {
    this.assertAlive();
    const before = this.dataRoot;
    const diagnostics: Diagnostic[] = [];
    const changes: Change[] = [];
    let structural = false;
    let draft = this.dataRoot;

    const reject = (code: DiagnosticCode, message: string, at: string): void => {
      diagnostics.push(diag(code, message, at));
    };
    const tx: Transaction = {
      setValue: (pointer, value, options = {}) => {
        const target = this.writableTarget(pointer, options, reject);
        if (!target) return;
        const errorsBefore = diagnostics.length;
        const clean = this.sanitize(value, pointer, reject);
        if (diagnostics.length > errorsBefore) return;
        draft = setAt(draft, target.tokens, clean === undefined ? undefined : clean, (d) => this.containerAt(target.tokens, d));
        changes.push({ tokens: target.tokens, node: target.loc.node, bindings: target.loc.bindings });
      },
      insertItem: (arrayPointer, value, index) => {
        const target = this.writableTarget(arrayPointer, {}, reject);
        if (!target) return;
        const node = this.plan.nodes[target.loc.node];
        if (node.kind !== 'array' || node.wildcardChild === undefined)
          return reject('UNKNOWN_PATH', `${arrayPointer} is not an array of items`, arrayPointer);
        const current = getAt(draft, target.tokens);
        const list = Array.isArray(current) ? current : [];
        if (list.length >= this.plan.limits.maxArrayItems)
          return reject('LIMIT_EXCEEDED', `Arrays are limited to ${this.plan.limits.maxArrayItems} items`, arrayPointer);
        const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length));
        const item = value === undefined ? this.initialItem(node.wildcardChild) : this.sanitize(value, arrayPointer, reject);
        const next = [...list.slice(0, at), item ?? null, ...list.slice(at)];
        draft = setAt(draft, target.tokens, Object.freeze(next) as JsonValue, (d) => this.containerAt(target.tokens, d));
        changes.push({ tokens: target.tokens, node: target.loc.node, bindings: target.loc.bindings });
        structural = true;
      },
      removeItem: (itemPointer) => {
        const tokens = parsePointer(itemPointer);
        const parent = tokens.slice(0, -1);
        const target = this.writableTarget(formatPointer(parent), {}, reject);
        if (!target) return;
        const list = getAt(draft, parent);
        const idx = Number(tokens[tokens.length - 1]);
        if (!Array.isArray(list) || !Number.isInteger(idx) || idx < 0 || idx >= list.length)
          return reject('UNKNOWN_PATH', `${itemPointer} is not an existing item`, itemPointer);
        draft = setAt(draft, parent, Object.freeze(list.filter((_, i) => i !== idx)) as JsonValue, (d) => this.containerAt(parent, d));
        changes.push({ tokens: parent, node: target.loc.node, bindings: target.loc.bindings });
        structural = true;
        this.forgetTouched(itemPointer);
      },
      moveItem: (arrayPointer, from, to) => {
        const target = this.writableTarget(arrayPointer, {}, reject);
        if (!target) return;
        const list = getAt(draft, target.tokens);
        if (!Array.isArray(list) || from < 0 || from >= list.length || to < 0 || to >= list.length)
          return reject('UNKNOWN_PATH', `Cannot move item ${from} to ${to} in ${arrayPointer}`, arrayPointer);
        const next = list.slice();
        next.splice(to, 0, next.splice(from, 1)[0]);
        draft = setAt(draft, target.tokens, Object.freeze(next) as JsonValue, (d) => this.containerAt(target.tokens, d));
        changes.push({ tokens: target.tokens, node: target.loc.node, bindings: target.loc.bindings });
        structural = true;
      },
    };

    try {
      fn(tx);
    } catch (e) {
      diagnostics.push(e instanceof FormspecError ? e.toDiagnostic() : diag('INVALID_POINTER', (e as Error).message));
    }
    if (diagnostics.length) return { ok: false, diagnostics, changed: [] };
    const effective = changes.filter((c) => !jsonEqual(getAt(before, c.tokens), getAt(draft, c.tokens)));
    if (effective.length === 0) return { ok: true, diagnostics: [], changed: [] };
    this.dataRoot = draft;
    const changed = new Set(effective.map((c) => formatPointer(c.tokens)));
    for (const p of this.settle(effective)) changed.add(p);
    this.emit([...changed], structural, 'write');
    return { ok: true, diagnostics: [], changed: [...changed] };
  }

  touch(pointer: string): void {
    this.assertAlive();
    if (this.touchedSet.has(pointer)) return;
    this.touchedSet.add(pointer);
    this.emit([pointer], false, 'touch');
  }

  touchAll(): void {
    for (const [nodeId] of this.plan.controlsByNode) for (const t of this.instancesOf(nodeId)) this.touchedSet.add(formatPointer(t));
    this.emit([], false, 'touch');
  }

  reset(data?: unknown): void {
    this.assertAlive();
    this.touchedSet.clear();
    if (data === undefined) {
      this.dataRoot = this.initial;
      this.recomputeAll();
    } else {
      this.load(data);
    }
    this.emit([''], true, 'reset');
  }

  snapshot(): FormSnapshot {
    return {
      format: 'formspec-session/1',
      planHash: this.plan.hash,
      data: this.dataRoot ?? null,
      initial: this.initial ?? null,
      touched: [...this.touchedSet].sort(),
    };
  }

  restore(snapshot: FormSnapshot): void {
    this.assertAlive();
    if (!snapshot || snapshot.format !== 'formspec-session/1')
      throw new FormspecError('INVALID_SNAPSHOT', 'Not a formspec session snapshot');
    if (snapshot.planHash !== this.plan.hash) {
      throw new FormspecError('INVALID_SNAPSHOT', 'The snapshot was taken with a different form contract; migrate it first');
    }
    this.dataRoot = toFrozenJson(snapshot.data, this.plan.limits.maxDataDepth) ?? undefined;
    this.initial = toFrozenJson(snapshot.initial, this.plan.limits.maxDataDepth) ?? undefined;
    this.touchedSet.clear();
    for (const t of snapshot.touched) this.touchedSet.add(t);
    this.recomputeAll();
    this.emit([''], true, 'restore');
  }

  dispose(): void {
    this.disposed = true;
    for (const c of this.controllers) c.abort('disposed');
    this.listeners.clear();
    this.derived.clear();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Stable fingerprint of the observable state; equal across engines for equal inputs (used by parity tests). */
  fingerprint(): string {
    const derived: Record<string, unknown> = {};
    for (const [id, m] of [...this.derived].sort((a, b) => a[0] - b[0])) {
      derived[id] = Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return canonicalStringify({ data: this.dataRoot ?? null, derived });
  }

  // ── Internals: data ─────────────────────────────────────────────────────────────────────────

  private assertAlive(): void {
    if (this.disposed) throw new FormspecError('DISPOSED', 'This session has been disposed');
  }

  private load(data: unknown): void {
    let clean: JsonValue | undefined;
    try {
      clean = toFrozenJson(data, this.plan.limits.maxDataDepth);
    } catch (e) {
      throw new FormspecError('LIMIT_EXCEEDED', (e as Error).message);
    }
    this.dataRoot = clean;
    if (this.applyDefaults) this.dataRoot = this.withDefaults(this.dataRoot, 0, []);
    this.recomputeAll();
    this.initial = this.dataRoot;
  }

  /** Fills `default`s for missing properties of existing objects (and of the root). */
  private withDefaults(value: JsonValue | undefined, nodeId: number, tokens: string[]): JsonValue | undefined {
    const node = this.plan.nodes[nodeId];
    if (value === undefined && node.defaultValue !== undefined) return toFrozenJson(node.defaultValue);
    if (nodeId === 0 && value === undefined && node.kind === 'object') value = Object.freeze({});
    if (isPlainObject(value)) {
      let out: Record<string, JsonValue> | null = null;
      for (const [key, child] of node.children) {
        const cur = value[key] as JsonValue | undefined;
        const next = this.withDefaults(cur, child, [...tokens, key]);
        if (next !== cur) {
          out ??= { ...(value as Record<string, JsonValue>) };
          if (next === undefined) delete out[key];
          else out[key] = next;
        }
      }
      return out ? (Object.freeze(out) as JsonValue) : value;
    }
    if (Array.isArray(value) && node.wildcardChild !== undefined) {
      let changed = false;
      const items = value.map((item, i) => {
        const next = this.withDefaults(item, node.prefixItems[i] ?? node.wildcardChild!, [...tokens, String(i)]);
        if (next !== item) changed = true;
        return next ?? null;
      });
      return changed ? (Object.freeze(items) as JsonValue) : value;
    }
    return value;
  }

  private initialItem(itemNode: number): JsonValue | null {
    const node = this.plan.nodes[itemNode];
    const seed = node.kind === 'object' ? Object.freeze({}) : undefined;
    const filled = this.applyDefaults ? this.withDefaults(seed as JsonValue | undefined, itemNode, []) : seed;
    return (filled as JsonValue | undefined) ?? null;
  }

  private sanitize(value: unknown, at: string, reject: (c: DiagnosticCode, m: string, at: string) => void): JsonValue | undefined | null {
    try {
      const clean = toFrozenJson(value, this.plan.limits.maxDataDepth);
      if (Array.isArray(clean) && clean.length > this.plan.limits.maxArrayItems) {
        reject('LIMIT_EXCEEDED', `Arrays are limited to ${this.plan.limits.maxArrayItems} items`, at);
        return null;
      }
      return clean;
    } catch (e) {
      reject('LIMIT_EXCEEDED', (e as Error).message, at);
      return null;
    }
  }

  private writableTarget(
    pointer: string,
    options: WriteOptions,
    reject: (c: DiagnosticCode, m: string, at: string) => void,
  ): { tokens: string[]; loc: Located } | undefined {
    let tokens: string[];
    try {
      tokens = parsePointer(pointer);
    } catch (e) {
      const err = e as FormspecError;
      reject(err.code ?? 'INVALID_POINTER', err.message, pointer);
      return undefined;
    }
    const loc = this.locate(tokens);
    if (!loc) {
      reject('UNKNOWN_PATH', `${pointer || '/'} is not a location of this form`, pointer);
      return undefined;
    }
    for (let id = loc.node; id >= 0; id = this.plan.nodes[id].parent) {
      if (this.plan.nodes[id].computed !== undefined) {
        reject('COMPUTED_FIELD', `${pointer || '/'} is computed by the form and cannot be written`, pointer);
        return undefined;
      }
    }
    if (!options.force) {
      if (this.schemaReadOnly(tokens)) {
        reject('READ_ONLY', `${pointer || '/'} is read-only`, pointer);
        return undefined;
      }
      if (this.presentation(tokens, loc.node).readOnly) {
        reject('READ_ONLY', `${pointer || '/'} is read-only in the current state`, pointer);
        return undefined;
      }
    }
    return { tokens, loc };
  }

  private schemaReadOnly(tokens: readonly string[]): boolean {
    const loc = this.locate(tokens);
    for (let id = loc?.node ?? -1; id >= 0; id = this.plan.nodes[id].parent) if (this.plan.nodes[id].readOnly) return true;
    return false;
  }

  private containerAt(tokens: readonly string[], depth: number): ContainerKind {
    const id = this.locate(tokens.slice(0, depth + 1))?.node;
    return id !== undefined && this.plan.nodes[id].kind === 'array' ? 'array' : 'object';
  }

  locate(tokens: readonly string[]): Located | undefined {
    const nodes = this.plan.nodes;
    let id = 0;
    const bindings: string[] = [];
    for (const t of tokens) {
      let n: PlanNode = nodes[id];
      if (n.recursiveOf !== undefined) n = nodes[n.recursiveOf];
      let next = n.children.get(t);
      if (next === undefined && n.kind !== 'object' && /^(0|[1-9][0-9]*)$/.test(t)) next = n.prefixItems[Number(t)];
      if (next === undefined && n.wildcardChild !== undefined) {
        if (n.kind === 'array' && !/^(0|[1-9][0-9]*)$/.test(t)) return undefined;
        if (n.kind !== 'array' && n.keyPatterns.length && !n.keyPatterns.some((p) => new RegExp(p, 'u').test(t))) return undefined;
        next = n.wildcardChild;
        bindings.push(t);
      }
      if (next === undefined) return undefined;
      id = next;
    }
    return { node: id, bindings: bindings.slice(0, nodes[id].wildcards) };
  }

  private enumerate(nodeId: number, restriction: readonly string[]): { tokens: string[]; bindings: string[] }[] {
    const node = this.plan.nodes[nodeId];
    const template = node.template;
    const out: { tokens: string[]; bindings: string[] }[] = [];
    const walk = (i: number, tokens: string[], bindings: string[], value: unknown, parentNode: number) => {
      if (i === template.length) {
        out.push({ tokens, bindings });
        return;
      }
      const t = template[i];
      const pn = this.plan.nodes[parentNode];
      const childNode = t === WILDCARD ? pn.wildcardChild! : (pn.children.get(t) ?? pn.prefixItems[Number(t)] ?? pn.wildcardChild!);
      if (t !== WILDCARD) {
        walk(
          i + 1,
          [...tokens, t],
          bindings,
          isPlainObject(value) || Array.isArray(value) ? (value as Record<string, unknown>)[t] : undefined,
          childNode,
        );
        return;
      }
      const forced = bindings.length < restriction.length ? restriction[bindings.length] : undefined;
      const keys: string[] = Array.isArray(value)
        ? value.map((_, idx) => String(idx)).slice(pn.prefixItems.length)
        : isPlainObject(value)
          ? Object.keys(value).filter((k) => !pn.children.has(k))
          : [];
      for (const k of forced === undefined ? keys : keys.filter((k) => k === forced)) {
        walk(i + 1, [...tokens, k], [...bindings, k], (value as Record<string, unknown>)[k], childNode);
      }
    };
    walk(0, [], [], this.dataRoot, 0);
    return out;
  }

  private forgetTouched(prefix: string): void {
    for (const p of [...this.touchedSet]) if (p === prefix || p.startsWith(prefix + '/')) this.touchedSet.delete(p);
  }

  private emit(changed: string[], structural: boolean, reason: SessionChange['reason']): void {
    this.versionCounter++;
    const event: SessionChange = { version: this.versionCounter, changed, structural, reason };
    for (const l of [...this.listeners]) l(event);
  }

  // ── Internals: derivations ──────────────────────────────────────────────────────────────────

  private recomputeAll(): void {
    this.derived.clear();
    const all = this.plan.order.map((id) => ({ id, restriction: null as Set<string> | null }));
    this.propagate(new Map(all.map((x) => [x.id, x.restriction])));
    this.settleHidden();
    this.versionCounter++;
  }

  /** Propagates changes, then applies `clear` hidden-value policies until stable. Returns computed pointers that changed. */
  private settle(changes: readonly Change[]): string[] {
    const changed: string[] = [];
    let pending = this.pendingFor(changes);
    for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
      changed.push(...this.propagate(pending));
      const cleared = this.clearHidden();
      if (cleared.length === 0) return changed;
      changed.push(...cleared.map((c) => formatPointer(c.tokens)));
      pending = this.pendingFor(cleared);
    }
    this.report('CIRCULAR_DEPENDENCY', 'Hidden-value clearing did not settle; rules and cleared values depend on each other', '');
    return changed;
  }

  private settleHidden(): void {
    for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
      const cleared = this.clearHidden();
      if (cleared.length === 0) return;
      this.propagate(this.pendingFor(cleared));
    }
  }

  private pendingFor(changes: readonly Change[]): Map<number, Set<string> | null> {
    const pending = new Map<number, Set<string> | null>();
    for (const c of changes) {
      for (const ref of this.plan.dependents.get(c.node) ?? []) {
        this.enqueue(pending, ref.derivation, c.bindings.slice(0, Math.min(ref.shared, c.bindings.length)));
      }
    }
    return pending;
  }

  private enqueue(pending: Map<number, Set<string> | null>, derivation: number, restriction: readonly string[]): void {
    if (pending.has(derivation) && pending.get(derivation) === null) return;
    if (restriction.length === 0) {
      pending.set(derivation, null);
      return;
    }
    const set = pending.get(derivation) ?? new Set<string>();
    set.add(JSON.stringify(restriction));
    pending.set(derivation, set);
  }

  /** Single pass in rank order. A computed write enqueues its dependents, which always rank higher. */
  private propagate(pending: Map<number, Set<string> | null>): string[] {
    const changed: string[] = [];
    if (pending.size === 0) return changed;
    for (const id of this.plan.order) {
      if (!pending.has(id)) continue;
      const restrictionSet = pending.get(id)!;
      pending.delete(id);
      const d = this.plan.derivations[id];
      const restrictions = restrictionSet === null ? [[]] : [...restrictionSet].map((r) => JSON.parse(r) as string[]);
      const seen = new Set<string>();
      for (const restriction of restrictions) {
        for (const inst of this.enumerate(d.owner, restriction)) {
          const key = formatPointer(inst.tokens);
          if (seen.has(key)) continue;
          seen.add(key);
          const write = this.run(d, inst.tokens, key);
          if (write) {
            changed.push(key);
            for (const ref of this.plan.dependents.get(d.owner) ?? []) {
              this.enqueue(pending, ref.derivation, inst.bindings.slice(0, Math.min(ref.shared, inst.bindings.length)));
            }
          }
        }
      }
      if (pending.size === 0) break;
    }
    return changed;
  }

  /** Evaluates one derivation instance. Returns true when it wrote a computed value. */
  private run(d: Derivation, base: string[], key: string): boolean {
    const store = (value: unknown) => {
      let m = this.derived.get(d.id);
      if (!m) this.derived.set(d.id, (m = new Map()));
      m.set(key, value);
    };
    if (d.broken) {
      store(null);
      return false;
    }
    const scope = this.scope(base, d.at);
    switch (d.kind) {
      case 'computed': {
        const node = this.plan.nodes[d.owner];
        const result = evaluate(d.expr!.root, scope);
        const next = result === null && !node.types.includes('null') ? undefined : result;
        const cur = getAt(this.dataRoot, base);
        if (jsonEqual(cur, next)) return false;
        this.dataRoot = setAt(this.dataRoot, base, next === undefined ? undefined : (toFrozenJson(next) as JsonValue), (depth) =>
          this.containerAt(base, depth),
        );
        return true;
      }
      case 'ui-expr':
        store(truthy(evaluate(d.expr!.root, scope)));
        return false;
      case 'ui-schema': {
        const ui = d.ui!;
        const value = getAt(this.dataRoot, [...base, ...ui.scopeTokens]);
        store(value === undefined && ui.failWhenUndefined ? false : this.validator.testSchema(ui.schema, value ?? null));
        return false;
      }
      case 'required': {
        const req = d.required!;
        const obj = getAt(this.dataRoot, base);
        if (!isPlainObject(obj)) {
          store([]);
        } else if (req.kind === 'dependent') {
          store(Object.hasOwn(obj, req.property) ? req.required : []);
        } else {
          store(this.validator.testAt(req.ifPath, obj) ? req.thenRequired : req.elseRequired);
        }
        return false;
      }
      case 'check': {
        const check = d.check!;
        if (check.whenExpr && !truthy(evaluate(check.whenExpr.root, scope))) {
          store(null);
          return false;
        }
        store(check.args.map((a) => evaluate(a.root, scope)));
        return false;
      }
      case 'assert': {
        const rule = d.rule!;
        if (rule.whenExpr && !truthy(evaluate(rule.whenExpr.root, scope))) {
          store(null);
          return false;
        }
        store(truthy(evaluate(d.expr!.root, scope)));
        return false;
      }
    }
  }

  private scope(base: readonly string[], at: string): EvalScope {
    return {
      base,
      read: (tokens) => getAt(this.dataRoot, tokens),
      select: (sel, b) => this.select(sel, b),
      plugin: (name) => this.plugins.get(name),
      report: (code, message) => this.report(code, message, `${at} @ ${formatPointer(base) || '/'}`),
    };
  }

  private select(sel: CompiledSelector, base: readonly string[]): string[][] {
    const prefix = sel.path.up < 0 ? [] : base.slice(0, Math.max(0, base.length - sel.path.up));
    const restrictionFromBase = this.locate(prefix)?.bindings ?? [];
    const out: string[][] = [];
    for (const target of selectorTargets(this.plan, sel)) {
      const shared = Math.min(restrictionFromBase.length, this.plan.nodes[target].wildcards);
      for (const inst of this.enumerate(target, restrictionFromBase.slice(0, shared))) {
        if (sel.path.up < 0 || prefix.every((t, i) => inst.tokens[i] === t)) out.push(inst.tokens);
      }
    }
    return out;
  }

  private report(code: DiagnosticCode, message: string, at: string): void {
    const key = `${code}|${at}|${message}`;
    if (!this.runtimeDiagnostics.has(key)) this.runtimeDiagnostics.set(key, diag(code, message, at, 'warning'));
  }

  // ── Internals: presentation ─────────────────────────────────────────────────────────────────

  private indexUi(el: PlanUiElement, parent: PlanUiElement | undefined): void {
    this.uiParent.set(el, parent);
    for (const child of el.elements) this.indexUi(child, el);
    if (el.detail) this.indexUi(el.detail, el);
  }

  private conditionValue(c: PlanUiCondition, key: string): boolean {
    if (c.kind === 'derivation') return this.derived.get(c.derivation!)?.get(key) === true;
    if (c.kind === 'and') return c.children!.every((x) => this.conditionValue(x, key));
    return c.children!.some((x) => this.conditionValue(x, key));
  }

  private effectsOf(el: PlanUiElement, ctx: readonly string[]): Partial<Record<RuleEffect, boolean>> {
    const out: Partial<Record<RuleEffect, boolean>> = {};
    if (!el.rules.length) return out;
    const key = formatPointer(ctx);
    for (const rule of el.rules) {
      const v = this.conditionValue(rule.condition, key);
      const prev = out[rule.effect];
      out[rule.effect] =
        rule.effect === 'SHOW' || rule.effect === 'ENABLE' || rule.effect === 'WRITABLE' ? (prev ?? true) && v : (prev ?? false) || v;
    }
    return out;
  }

  private presentation(
    tokens: readonly string[],
    nodeId: number,
  ): { visible: boolean; enabled: boolean; readOnly: boolean; presented: boolean } {
    let presented = false;
    let visible = false;
    let enabled = false;
    let readOnly = true;
    for (let id = nodeId; id >= 0; id = this.plan.nodes[id].parent) {
      const controls = this.plan.controlsByNode.get(id);
      if (!controls?.length) continue;
      const prefix = tokens.slice(0, this.plan.nodes[id].template.length);
      presented = true;
      for (const c of controls) {
        const s = this.elementState(c, prefix);
        visible ||= s.visible;
        enabled ||= s.enabled;
        readOnly &&= s.readOnly;
      }
      break;
    }
    if (!presented) return { visible: true, enabled: true, readOnly: false, presented: false };
    return { visible, enabled, readOnly, presented };
  }

  private isRequired(tokens: readonly string[], node: PlanNode): boolean {
    if (node.requiredStatic) return true;
    if (node.parent < 0) return false;
    const key = formatPointer(tokens.slice(0, -1));
    const prop = tokens[tokens.length - 1];
    for (const d of this.nodeDerivations.get(node.parent) ?? []) {
      if (d.kind !== 'required') continue;
      const list = this.derived.get(d.id)?.get(key);
      if (Array.isArray(list) && list.includes(prop)) return true;
    }
    return false;
  }

  /** Applies `clear` to locations that are now hidden. */
  private clearHidden(): Change[] {
    const cleared: Change[] = [];
    for (const [nodeId, controls] of this.plan.controlsByNode) {
      if (!controls.some((c) => c.hiddenValues === 'clear' || (c.hiddenValues === 'keep' && this.hiddenDefault === 'clear'))) continue;
      const node = this.plan.nodes[nodeId];
      if (node.computed !== undefined || node.readOnly) continue;
      for (const inst of this.enumerate(nodeId, [])) {
        if (getAt(this.dataRoot, inst.tokens) === undefined) continue;
        if (this.presentation(inst.tokens, nodeId).visible) continue;
        this.dataRoot = setAt(this.dataRoot, inst.tokens, undefined, (depth) => this.containerAt(inst.tokens, depth));
        cleared.push({ tokens: inst.tokens, node: nodeId, bindings: inst.bindings });
      }
    }
    return cleared;
  }

  /** Concrete pointer a relative issue path designates, from the owner instance key. */
  private issueTarget(key: string, path: string): string {
    const baseTokens = parsePointer(key);
    const m = /^(0|[1-9][0-9]*)(\/.*)?$/.exec(path);
    const up = m ? Number(m[1]) : 0;
    return formatPointer([...baseTokens.slice(0, Math.max(0, baseTokens.length - up)), ...parsePointer(m?.[2] ?? '')]);
  }

  private checkInstances(): CheckInstance[] {
    const out: CheckInstance[] = [];
    for (const d of this.plan.derivations) {
      if (d.kind !== 'check' || d.broken) continue;
      for (const [key, value] of this.derived.get(d.id) ?? []) {
        if (!Array.isArray(value)) continue;
        const args = value as JsonValue[];
        out.push({ derivation: d, pointer: this.issueTarget(key, d.check!.path), args, key: `${d.id}|${key}|${canonicalStringify(args)}` });
      }
    }
    return out;
  }

  private checkIssues(): ValidationIssue[] {
    const out: ValidationIssue[] = [];
    for (const i of this.checkInstances()) {
      const result = this.checkResults.get(i.key);
      if (!result || result.ok) continue;
      out.push({
        pointer: i.pointer,
        keyword: 'x-checks',
        message: result.message,
        schemaPath: i.derivation.at,
        source: 'check',
        ruleId: i.derivation.check!.id,
      });
    }
    return out;
  }

  /** How many async checks apply now (optionally reporting at `pointer`), have a result for the current values, are running. */
  checkStatus(pointer?: string): CheckStatus {
    const list = this.checkInstances().filter((i) => pointer === undefined || i.pointer === pointer);
    return {
      total: list.length,
      done: list.filter((i) => this.checkResults.has(i.key)).length,
      running: list.filter((i) => this.inflight.has(i.key)).length,
    };
  }

  /**
   * Runs the async checks that apply to the current data (all, or those reporting at `pointers`) and resolves with
   * their failing issues. Results are cached by argument values, concurrent runs of the same check share one call,
   * and a result invalidates itself when its arguments change. Each completed check emits a `check` change.
   */
  async runChecks(options: CheckOptions = {}): Promise<ValidationIssue[]> {
    this.assertAlive();
    const all = this.checkInstances();
    const live = new Set(all.map((i) => i.key));
    for (const key of [...this.checkResults.keys()]) if (!live.has(key)) this.checkResults.delete(key);
    const within = (pointer: string) => !options.pointers || options.pointers.some((p) => pointer === p || pointer.startsWith(p + '/'));
    const list = all.filter((i) => within(i.pointer));
    await Promise.all(list.map((i) => this.runCheck(i, options.signal)));
    return this.checkIssues().filter((issue) => within(issue.pointer));
  }

  /** `validate()` after running every applicable async check: the full contract, synchronous and asynchronous parts. */
  async validateAsync(options: Omit<CheckOptions, 'pointers'> = {}): Promise<ValidationResult> {
    await this.runChecks(options);
    return this.validate();
  }

  private runCheck(i: CheckInstance, outer?: AbortSignal): Promise<void> {
    if (this.checkResults.has(i.key)) return Promise.resolve();
    const running = this.inflight.get(i.key);
    if (running) return running;
    const check = i.derivation.check!;
    const fn = this.checks.get(check.use)!;
    const controller = new AbortController();
    this.controllers.add(controller);
    const onOuterAbort = () => controller.abort(outer?.reason);
    outer?.addEventListener('abort', onOuterAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort('timeout');
        reject(new Error(`Check "${check.id}" timed out after ${check.timeoutMs} ms`));
      }, check.timeoutMs);
    });
    const aborted = new Promise<never>((_, reject) =>
      controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
    );
    const task = (async () => {
      let result: { ok: boolean; message: string } | null = null;
      try {
        const value = await Promise.race([Promise.resolve().then(() => fn(i.args, { signal: controller.signal })), timeout, aborted]);
        result =
          value === false
            ? { ok: false, message: check.message }
            : typeof value === 'string'
              ? { ok: false, message: value }
              : { ok: true, message: '' };
      } catch (e) {
        const cancelled = outer?.aborted || this.disposed;
        if (!cancelled) {
          this.report('CHECK_FAILED', `Check "${check.id}" failed: ${(e as Error).message}`, i.derivation.at);
          result = check.onError === 'pass' ? { ok: true, message: '' } : { ok: false, message: check.message };
        }
      } finally {
        clearTimeout(timer);
        outer?.removeEventListener('abort', onOuterAbort);
        this.controllers.delete(controller);
        this.inflight.delete(i.key);
      }
      if (result && !this.disposed) {
        this.checkResults.set(i.key, result);
        this.emit([i.pointer], false, 'check');
      }
    })();
    this.inflight.set(i.key, task);
    this.emit([i.pointer], false, 'check');
    return task;
  }

  private ruleIssues(): ValidationIssue[] {
    const out: ValidationIssue[] = [];
    for (const d of this.plan.derivations) {
      if (d.kind !== 'assert') continue;
      const rule = d.rule!;
      for (const [key, value] of this.derived.get(d.id) ?? []) {
        if (value !== false && !d.broken) continue;
        const baseTokens = parsePointer(key);
        const m = /^(0|[1-9][0-9]*)(\/.*)?$/.exec(rule.path);
        const up = m ? Number(m[1]) : 0;
        const target = [...baseTokens.slice(0, Math.max(0, baseTokens.length - up)), ...parsePointer(m?.[2] ?? '')];
        out.push({
          pointer: formatPointer(target),
          keyword: 'x-rules',
          message: rule.message,
          schemaPath: d.at,
          source: 'rule',
          ruleId: rule.id,
        });
      }
    }
    return out;
  }

  /** @internal Read access for output builders. */
  schemaOf(node: number): Readonly<JsonSchemaObject> {
    return this.plan.nodes[node].schema;
  }
}
