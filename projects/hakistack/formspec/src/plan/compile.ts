import {
  JSON_SCHEMA_2020_12,
  type DataCheck,
  type DataRule,
  type JsonSchema,
  type JsonSchemaObject,
  type JsonType,
  type UiSchema,
} from '../contracts.js';
import { diag, type Diagnostic } from '../diagnostics.js';
import { compileExpr, type CompiledExpr, type CompiledSelector, type RefPath } from '../expr/ast.js';
import { canonicalStringify, fnv1a64, isPlainObject, jsonEqual, toFrozenJson, type JsonValue } from '../json.js';
import { resolveLimits, type FormspecLimits } from '../limits.js';
import { escapeToken, formatPointer, isForbiddenSegment, isIndexToken } from '../pointer.js';
import { checkPatterns } from '../security.js';
import { SchemaIndex } from './schema-index.js';
import { checkSchemaShape } from './schema-shape.js';
import {
  WILDCARD,
  type ConditionalRequired,
  type DepEdge,
  type DependentRef,
  type Derivation,
  type DerivationKind,
  type FormPlan,
  type NodeKind,
  type PlanNode,
  type PlanUiElement,
} from './types.js';
import { compileUi } from './ui.js';

export interface CompileFormInput {
  schema: unknown;
  uiSchema?: unknown;
  /** Extra schema resources `$ref` may point to, by URI. Nothing else is ever resolved. */
  resources?: Record<string, unknown>;
  limits?: Partial<FormspecLimits>;
  /** Names of plugin operations available to expressions (`x:<name>`). */
  pluginOps?: readonly string[];
  /** Names of async checks the application registers (`x-checks[].use`). Unknown names are compile errors. */
  pluginChecks?: readonly string[];
  /** Relaxations for schemas you trust. Never set these for schemas from third parties. */
  trust?: { allowSuspiciousPatterns?: boolean };
}

interface SourceEntry {
  readonly schema: JsonSchema;
  readonly base: string;
  readonly conditional: boolean;
}

interface MutableNode extends Omit<PlanNode, 'children' | 'prefixItems' | 'dataRules' | 'computed'> {
  children: Map<string, number>;
  prefixItems: number[];
  dataRules: number[];
  computed?: number;
}

interface MutableDerivation extends Omit<Derivation, 'rank' | 'broken' | 'deps'> {
  rank: number;
  broken: boolean;
  deps: DepEdge[];
}

const SCALAR_TYPES = new Set<JsonType>(['string', 'number', 'integer', 'boolean', 'null']);

/** Builds the reusable, immutable plan of a form. Pure and synchronous; problems are reported, not thrown. */
export function compileForm(input: CompileFormInput): FormPlan {
  return new PlanBuilder(input).build();
}

export class PlanBuilder {
  readonly diagnostics: Diagnostic[] = [];
  readonly nodes: MutableNode[] = [];
  readonly derivations: MutableDerivation[] = [];
  readonly limits: Readonly<FormspecLimits>;
  readonly pluginOps: ReadonlySet<string>;
  readonly selectorTargets = new Map<CompiledSelector, readonly number[]>();
  schema: JsonSchema;
  readonly resources: Record<string, JsonSchema> = {};
  private readonly index: SchemaIndex;
  private readonly uiInput: unknown;
  private readonly trust: { allowSuspiciousPatterns?: boolean };
  private pendingComputed: { node: number; expr: unknown; at: string }[] = [];
  private pendingRules: { node: number; rule: unknown; at: string }[] = [];
  private pendingChecks: { node: number; check: unknown; at: string }[] = [];
  private readonly checkNames: ReadonlySet<string>;
  private readonly usedChecks = new Set<string>();

  constructor(input: CompileFormInput) {
    this.limits = resolveLimits(input.limits);
    this.pluginOps = new Set(input.pluginOps ?? []);
    this.checkNames = new Set(input.pluginChecks ?? []);
    this.schema = this.ingestSchema(input.schema);
    for (const [uri, res] of Object.entries(input.resources ?? {})) {
      const frozen = toFrozenJson(res);
      if (typeof frozen === 'boolean' || isPlainObject(frozen)) this.resources[uri] = frozen as JsonSchema;
      else this.diagnostics.push(diag('INVALID_SCHEMA', `Resource ${uri} is not a schema`));
    }
    this.index = new SchemaIndex(this.schema, this.resources, this.limits.maxSchemaDepth * 4);
    this.uiInput = input.uiSchema === undefined ? undefined : toFrozenJson(input.uiSchema);
    this.trust = input.trust ?? {};
  }

  private ingestSchema(raw: unknown): JsonSchema {
    let frozen: JsonValue | undefined;
    try {
      frozen = toFrozenJson(raw, this.limits.maxSchemaDepth * 8);
    } catch (e) {
      this.diagnostics.push(diag('INVALID_SCHEMA', (e as Error).message));
      return false;
    }
    if (typeof frozen !== 'boolean' && !isPlainObject(frozen)) {
      this.diagnostics.push(diag('INVALID_SCHEMA', 'A schema must be an object or a boolean'));
      return false;
    }
    const dialect = isPlainObject(frozen) ? frozen['$schema'] : undefined;
    if (dialect !== undefined && dialect !== JSON_SCHEMA_2020_12 && dialect !== `${JSON_SCHEMA_2020_12}#`) {
      this.diagnostics.push(diag('UNSUPPORTED_FEATURE', `Only JSON Schema 2020-12 is supported, got ${String(dialect)}`, '#/$schema'));
    }
    return frozen as JsonSchema;
  }

  build(): FormPlan {
    const shape = [
      ...checkSchemaShape(this.schema),
      ...Object.entries(this.resources).flatMap(([uri, res]) => checkSchemaShape(res, `${uri}#`)),
    ];
    if (shape.length) {
      this.diagnostics.push(...shape);
      this.schema = false;
    }
    const patternPolicy = { maxPatternLength: this.limits.maxPatternLength, allowSuspiciousPatterns: this.trust.allowSuspiciousPatterns };
    this.diagnostics.push(...checkPatterns(this.schema, patternPolicy));
    for (const [uri, res] of Object.entries(this.resources)) this.diagnostics.push(...checkPatterns(res, patternPolicy, `${uri}#`));
    this.buildNode([{ schema: this.schema, base: this.index.rootBase, conditional: false }], [], -1, '', 0, new Map(), false);
    for (const p of this.pendingComputed) this.addComputed(p.node, p.expr, p.at);
    for (const p of this.pendingRules) this.addDataRule(p.node, p.rule, p.at);
    for (const p of this.pendingChecks) this.addCheck(p.node, p.check, p.at);
    for (const n of this.nodes) for (const c of n.conditionalRequired) this.addRequiredDerivation(n.id, c);
    const ui = compileUi(this, this.uiInput as UiSchema | undefined);
    this.diagnostics.push(...this.index.diagnostics);
    const dependents = this.buildDependents();
    this.rank(dependents);
    const order = this.derivations.map((d) => d.id).sort((a, b) => this.derivations[a].rank - this.derivations[b].rank || a - b);
    const byPointer = new Map<string, number>();
    for (const n of this.nodes) if (!byPointer.has(n.pointer)) byPointer.set(n.pointer, n.id);
    const controlsByNode = new Map<number, PlanUiElement[]>();
    for (const el of ui.controls) {
      if (el.node === undefined) continue;
      const list = controlsByNode.get(el.node) ?? [];
      list.push(el);
      controlsByNode.set(el.node, list);
    }
    const plan: FormPlan = {
      schema: this.schema,
      uiSchema: ui.source,
      uiGenerated: ui.generated,
      nodes: this.nodes as readonly PlanNode[],
      derivations: this.derivations as readonly Derivation[],
      order,
      ui: ui.root,
      controlsByNode,
      dependents,
      byPointer,
      diagnostics: dedupe(this.diagnostics),
      limits: this.limits,
      pluginOps: [...this.pluginOps],
      pluginChecks: [...this.usedChecks],
      resources: this.resources,
      hash: fnv1a64(canonicalStringify({ schema: this.schema, uiSchema: ui.source })),
    };
    selectorTargetsOf.set(plan, this.selectorTargets);
    return plan;
  }

  // ── Nodes ───────────────────────────────────────────────────────────────────────────────────

  private expand(entries: readonly SourceEntry[], at: string): SourceEntry[] {
    const out: SourceEntry[] = [];
    const seen = new Set<object>();
    const visit = (entry: SourceEntry, hops: number): void => {
      const s = entry.schema;
      if (typeof s === 'boolean') {
        out.push(entry);
        return;
      }
      if (s === null || typeof s !== 'object' || Array.isArray(s)) {
        this.diagnostics.push(diag('INVALID_SCHEMA', 'A subschema must be an object or a boolean', at));
        return;
      }
      if (seen.has(s)) return;
      seen.add(s);
      const base = this.index.locationOf(s)?.base ?? entry.base;
      out.push({ schema: s, base, conditional: entry.conditional });
      for (const key of ['$ref', '$dynamicRef'] as const) {
        const ref = s[key];
        if (typeof ref !== 'string') continue;
        if (hops >= this.limits.maxRefDepth) {
          this.diagnostics.push(diag('LIMIT_EXCEEDED', `More than ${this.limits.maxRefDepth} chained references`, at));
          continue;
        }
        const target = this.index.resolve(ref, base, `${this.index.locationOf(s)?.path ?? at}/${key}`);
        if (target) visit({ schema: target.schema, base: target.base, conditional: entry.conditional }, hops + 1);
      }
      if (Array.isArray(s.allOf)) for (const sub of s.allOf) visit({ schema: sub, base, conditional: entry.conditional }, hops);
      for (const key of ['then', 'else'] as const) if (s[key] !== undefined) visit({ schema: s[key]!, base, conditional: true }, hops);
      for (const key of ['anyOf', 'oneOf'] as const) {
        const list = s[key];
        if (Array.isArray(list)) for (const sub of list) visit({ schema: sub, base, conditional: true }, hops);
      }
      if (isPlainObject(s.dependentSchemas)) {
        for (const sub of Object.values(s.dependentSchemas)) visit({ schema: sub, base, conditional: true }, hops);
      }
    };
    for (const e of entries) visit(e, 0);
    return out;
  }

  private buildNode(
    rawEntries: readonly SourceEntry[],
    template: string[],
    parent: number,
    key: string,
    depth: number,
    ancestors: Map<object, number>,
    requiredStatic: boolean,
  ): number {
    const id = this.nodes.length;
    const pointer = formatPointer(template);
    const firstObj = rawEntries.find((e) => typeof e.schema !== 'boolean')?.schema;
    const schemaPath = (firstObj !== undefined && this.index.locationOf(firstObj)?.path) || `#${pointer}`;
    if (id >= this.limits.maxPlanNodes) {
      this.diagnostics.push(diag('LIMIT_EXCEEDED', `Schema compiles to more than ${this.limits.maxPlanNodes} locations`, schemaPath));
      return -1;
    }
    if (depth > this.limits.maxSchemaDepth) {
      this.diagnostics.push(diag('LIMIT_EXCEEDED', `Schema depth exceeds ${this.limits.maxSchemaDepth}`, schemaPath));
      return -1;
    }
    const entries = this.expand(rawEntries, schemaPath);
    const recursiveOf = entries.reduce<number | undefined>(
      (found, e) => found ?? (typeof e.schema !== 'boolean' ? ancestors.get(e.schema) : undefined),
      undefined,
    );
    const unconditional = entries.filter((e) => !e.conditional);
    const objects = (list: readonly SourceEntry[]) =>
      list.map((e) => e.schema).filter((s): s is JsonSchemaObject => typeof s !== 'boolean');
    const merged: Record<string, unknown> = {};
    for (const s of objects(unconditional))
      for (const k of Object.keys(s)) if (!(k in merged)) merged[k] = (s as Record<string, unknown>)[k];
    const types = this.typesOf(objects(unconditional), objects(entries));
    const kind = this.kindOf(types, objects(entries));
    const readOnly = objects(unconditional).some((s) => s.readOnly === true) || merged['x-computed'] !== undefined;

    const node: MutableNode = {
      id,
      template: Object.freeze([...template]),
      pointer,
      schemaPath,
      parent,
      key,
      depth,
      kind,
      types,
      schema: Object.freeze(merged) as JsonSchemaObject,
      sources: Object.freeze(entries.map((e) => e.schema)),
      title: typeof merged['title'] === 'string' ? merged['title'] : undefined,
      description: typeof merged['description'] === 'string' ? merged['description'] : undefined,
      defaultValue: merged['default'] as JsonValue | undefined,
      enumValues: Array.isArray(merged['enum']) ? (merged['enum'] as JsonValue[]) : undefined,
      constValue: 'const' in merged ? (merged['const'] as JsonValue) : undefined,
      format: typeof merged['format'] === 'string' ? merged['format'] : undefined,
      readOnly,
      requiredStatic,
      conditional: entries.length > 0 && unconditional.length === 0,
      children: new Map(),
      prefixItems: [],
      keyPatterns: [],
      recursiveOf,
      wildcards: template.filter((t) => t === WILDCARD).length,
      conditionalRequired: [],
      dataRules: [],
    };
    this.nodes.push(node);
    if (recursiveOf !== undefined) {
      if (merged['x-computed'] !== undefined) {
        this.diagnostics.push(diag('UNSUPPORTED_FEATURE', 'Computed values inside recursive schemas are not supported', schemaPath));
      }
      return id;
    }
    if (merged['x-computed'] !== undefined)
      this.pendingComputed.push({ node: id, expr: merged['x-computed'], at: `${schemaPath}/x-computed` });

    const nextAncestors = new Map(ancestors);
    for (const s of objects(entries)) if (!nextAncestors.has(s)) nextAncestors.set(s, id);

    if (kind === 'object' || kind === 'any') this.buildObjectChildren(node, entries, template, depth, nextAncestors);
    if (kind === 'array' || kind === 'any') this.buildArrayChildren(node, entries, template, depth, nextAncestors);
    return id;
  }

  private typesOf(unconditional: readonly JsonSchemaObject[], all: readonly JsonSchemaObject[]): JsonType[] {
    for (const list of [unconditional, all]) {
      const declared = list.find((s) => s.type !== undefined)?.type;
      if (declared !== undefined) return Array.isArray(declared) ? [...declared] : [declared];
    }
    const inferred = new Set<JsonType>();
    for (const s of all) {
      if (s.properties || s.additionalProperties !== undefined || s.patternProperties || s.required) inferred.add('object');
      if (s.items !== undefined || s.prefixItems) inferred.add('array');
      const values = s.const !== undefined ? [s.const] : Array.isArray(s.enum) ? s.enum : [];
      for (const v of values)
        inferred.add(v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? 'number' : (typeof v as JsonType));
    }
    return [...inferred];
  }

  private kindOf(types: readonly JsonType[], all: readonly JsonSchemaObject[]): NodeKind {
    const nonNull = types.filter((t) => t !== 'null');
    if (nonNull.length === 1 && nonNull[0] === 'object') return 'object';
    if (nonNull.length === 1 && nonNull[0] === 'array') return 'array';
    if (types.length > 0 && types.every((t) => SCALAR_TYPES.has(t))) return 'scalar';
    if (types.length === 0 && all.some((s) => s.properties)) return 'object';
    return 'any';
  }

  private buildObjectChildren(
    node: MutableNode,
    entries: SourceEntry[],
    template: string[],
    depth: number,
    ancestors: Map<object, number>,
  ): void {
    const byKey = new Map<string, SourceEntry[]>();
    const required = new Set<string>();
    const wildcard: SourceEntry[] = [];
    const patterns: string[] = [];
    let explicitAdditional = false;
    for (const e of entries) {
      const s = e.schema;
      if (typeof s === 'boolean') continue;
      if (!e.conditional && Array.isArray(s.required)) for (const r of s.required) if (typeof r === 'string') required.add(r);
      if (isPlainObject(s.properties)) {
        for (const prop of Object.keys(s.properties)) {
          if (isForbiddenSegment(prop)) {
            this.diagnostics.push(diag('FORBIDDEN_PATH', `Property name "${prop}" is not allowed`, node.schemaPath));
            continue;
          }
          if (prop === WILDCARD) {
            this.diagnostics.push(
              diag('UNSUPPORTED_FEATURE', 'A property literally named "*" cannot be addressed by selectors', node.schemaPath, 'warning'),
            );
          }
          const list = byKey.get(prop) ?? [];
          list.push({ schema: s.properties[prop], base: e.base, conditional: e.conditional });
          byKey.set(prop, list);
        }
      }
      if (!e.conditional && s.additionalProperties !== undefined && s.additionalProperties !== false) {
        explicitAdditional = true;
        wildcard.push({ schema: s.additionalProperties, base: e.base, conditional: false });
      }
      if (!e.conditional && isPlainObject(s.patternProperties)) {
        for (const [pattern, sub] of Object.entries(s.patternProperties)) {
          patterns.push(pattern);
          wildcard.push({ schema: sub, base: e.base, conditional: false });
        }
      }
      if (!e.conditional && s.if !== undefined) {
        const ifPath = this.index.locationOf(s.if)?.path;
        if (ifPath) {
          (node.conditionalRequired as ConditionalRequired[]).push({
            kind: 'if',
            ifPath,
            thenRequired: requiredOf(s.then),
            elseRequired: requiredOf(s.else),
          });
        } else {
          this.diagnostics.push(
            diag('UNSUPPORTED_FEATURE', 'Boolean "if" schemas do not produce conditional requirements', node.schemaPath, 'info'),
          );
        }
      }
      if (!e.conditional && isPlainObject(s.dependentRequired)) {
        for (const [prop, list] of Object.entries(s.dependentRequired)) {
          if (Array.isArray(list))
            (node.conditionalRequired as ConditionalRequired[]).push({
              kind: 'dependent',
              property: prop,
              required: list.filter((x): x is string => typeof x === 'string'),
            });
        }
      }
      if (!e.conditional && isPlainObject(s.dependentSchemas)) {
        for (const [prop, sub] of Object.entries(s.dependentSchemas)) {
          const list = requiredOf(sub);
          if (list.length) (node.conditionalRequired as ConditionalRequired[]).push({ kind: 'dependent', property: prop, required: list });
        }
      }
      if (!e.conditional && Array.isArray(s['x-checks'])) {
        s['x-checks'].forEach((check, i) =>
          this.pendingChecks.push({ node: node.id, check, at: `${this.index.locationOf(s)?.path ?? node.schemaPath}/x-checks/${i}` }),
        );
      }
      if (!e.conditional && Array.isArray(s['x-rules'])) {
        s['x-rules'].forEach((rule, i) =>
          this.pendingRules.push({ node: node.id, rule, at: `${this.index.locationOf(s)?.path ?? node.schemaPath}/x-rules/${i}` }),
        );
      }
    }
    for (const [prop, list] of byKey) {
      const child = this.buildNode(list, [...template, prop], node.id, prop, depth + 1, ancestors, required.has(prop));
      if (child >= 0) node.children.set(prop, child);
    }
    if (wildcard.length) {
      const child = this.buildNode(wildcard, [...template, WILDCARD], node.id, WILDCARD, depth + 1, ancestors, false);
      if (child >= 0) {
        (node as { wildcardChild?: number }).wildcardChild = child;
        if (!explicitAdditional) (node as { keyPatterns: readonly string[] }).keyPatterns = Object.freeze(patterns);
      }
    }
  }

  private buildArrayChildren(
    node: MutableNode,
    entries: SourceEntry[],
    template: string[],
    depth: number,
    ancestors: Map<object, number>,
  ): void {
    const items: SourceEntry[] = [];
    let prefix: SourceEntry[][] = [];
    for (const e of entries) {
      const s = e.schema;
      if (typeof s === 'boolean' || e.conditional) continue;
      if (Array.isArray(s.items)) {
        this.diagnostics.push(diag('INVALID_SCHEMA', 'Array-form "items" is not valid in 2020-12; use "prefixItems"', node.schemaPath));
        continue;
      }
      if (s.items !== undefined) items.push({ schema: s.items, base: e.base, conditional: false });
      if (Array.isArray(s.prefixItems)) {
        prefix = s.prefixItems.map((sub, i) => [...(prefix[i] ?? []), { schema: sub, base: e.base, conditional: false }]);
      }
    }
    prefix.forEach((list, i) => {
      const child = this.buildNode(list, [...template, String(i)], node.id, String(i), depth + 1, ancestors, false);
      if (child >= 0) node.prefixItems.push(child);
    });
    if (items.length) {
      const child = this.buildNode(items, [...template, WILDCARD], node.id, WILDCARD, depth + 1, ancestors, false);
      if (child >= 0) (node as { wildcardChild?: number }).wildcardChild = child;
    }
  }

  // ── Locations ───────────────────────────────────────────────────────────────────────────────

  /** Maps template-or-concrete tokens to a plan node. `*` follows wildcard children; indices follow prefix or items. */
  resolveTemplate(tokens: readonly string[], from = 0): number | undefined {
    return resolveNode(this.nodes, tokens, from);
  }

  /** Climbs `up` levels from a template and appends `tokens`. Returns template tokens and how many owner wildcards survive. */
  relativeTemplate(owner: number, ref: RefPath): { tokens: string[]; shared: number } | undefined {
    const base = this.nodes[owner].template;
    if (ref.up < 0) return { tokens: [...ref.tokens], shared: 0 };
    if (ref.up > base.length) return undefined;
    const kept = base.slice(0, base.length - ref.up);
    return { tokens: [...kept, ...ref.tokens], shared: kept.filter((t) => t === WILDCARD).length };
  }

  ancestorsOf(id: number): number[] {
    const out: number[] = [];
    for (let p = this.nodes[id].parent; p >= 0; p = this.nodes[p].parent) out.push(p);
    return out;
  }

  descendantsOf(id: number): number[] {
    const out: number[] = [];
    const stack = [id];
    while (stack.length) {
      const n = this.nodes[stack.pop()!];
      const next = [...n.children.values(), ...n.prefixItems, ...(n.wildcardChild === undefined ? [] : [n.wildcardChild])];
      out.push(...next);
      stack.push(...next);
    }
    return out;
  }

  // ── Derivations ─────────────────────────────────────────────────────────────────────────────

  addDerivation(kind: DerivationKind, owner: number, at: string, extra: Partial<MutableDerivation> = {}): MutableDerivation {
    const d: MutableDerivation = { id: this.derivations.length, kind, owner, at, deps: [], rank: 0, broken: false, ...extra };
    this.derivations.push(d);
    return d;
  }

  compileExpression(raw: unknown, at: string): CompiledExpr | undefined {
    const res = compileExpr(raw, at, { limits: this.limits, pluginOps: this.pluginOps });
    this.diagnostics.push(...res.diagnostics);
    return res.expr;
  }

  /** Resolves every reference and selector of an expression against the owner template. False on any unknown path. */
  resolveExprDeps(expr: CompiledExpr, owner: number, at: string, out: DepEdge[]): boolean {
    let ok = true;
    for (const ref of expr.refs) {
      const rel = this.relativeTemplate(owner, ref);
      const node = rel && this.resolveTemplate(rel.tokens);
      if (!rel || node === undefined) {
        this.diagnostics.push(diag('UNKNOWN_PATH', `Reference ${refText(ref)} does not match any schema location`, at));
        ok = false;
        continue;
      }
      out.push({ node, shared: rel.shared });
    }
    for (const sel of expr.selectors) {
      const rel = this.relativeTemplate(owner, sel.path);
      const pathNode = rel && this.resolveTemplate(rel.tokens);
      if (!rel || pathNode === undefined) {
        this.diagnostics.push(diag('UNKNOWN_PATH', `Selector path ${refText(sel.path)} does not match any schema location`, at));
        ok = false;
        continue;
      }
      const targets = sel.where
        ? [pathNode, ...this.descendantsOf(pathNode)].filter((n) => n !== owner && matchesWhere(this.nodes[n].schema, sel.where!))
        : [pathNode];
      if (sel.where && targets.length === 0) {
        this.diagnostics.push(diag('UNKNOWN_PATH', `Selector "where" matches no schema location`, at, 'warning'));
      }
      this.selectorTargets.set(sel, Object.freeze(targets));
      for (const t of targets) {
        out.push({ node: t, shared: Math.min(rel.shared, this.nodes[t].wildcards) });
        if (sel.filter) {
          const filterRefs: DepEdge[] = [];
          const sub: CompiledExpr = { root: sel.filter, refs: sel.filterRefs, selectors: [], plugins: [], nodeCount: 0 };
          if (!this.resolveExprDeps(sub, t, at, filterRefs)) ok = false;
          for (const f of filterRefs) out.push({ node: f.node, shared: Math.min(rel.shared, f.shared) });
        }
      }
    }
    return ok;
  }

  private addComputed(node: number, raw: unknown, at: string): void {
    const expr = this.compileExpression(raw, at);
    const d = this.addDerivation('computed', node, at, { expr });
    this.nodes[node].computed = d.id;
    if (!expr || !this.resolveExprDeps(expr, node, at, d.deps)) d.broken = true;
  }

  private addDataRule(node: number, raw: unknown, at: string): void {
    if (!isPlainObject(raw) || typeof raw['id'] !== 'string' || typeof raw['message'] !== 'string' || raw['assert'] === undefined) {
      this.diagnostics.push(diag('INVALID_SCHEMA', 'An x-rules entry needs "id", "assert" and "message"', at));
      return;
    }
    const rule = raw as unknown as DataRule;
    const expr = this.compileExpression(rule.assert, `${at}/assert`);
    const whenExpr = rule.when !== undefined ? this.compileExpression(rule.when, `${at}/when`) : undefined;
    const d = this.addDerivation('assert', node, at, { expr, rule: { ...rule, whenExpr, path: rule.path ?? '0' } });
    this.nodes[node].dataRules.push(d.id);
    if (!expr || (rule.when !== undefined && !whenExpr)) d.broken = true;
    if (expr && !this.resolveExprDeps(expr, node, at, d.deps)) d.broken = true;
    if (whenExpr && !this.resolveExprDeps(whenExpr, node, at, d.deps)) d.broken = true;
  }

  private addCheck(node: number, raw: unknown, at: string): void {
    if (!isPlainObject(raw) || typeof raw['id'] !== 'string' || typeof raw['use'] !== 'string' || typeof raw['message'] !== 'string') {
      this.diagnostics.push(diag('INVALID_SCHEMA', 'An x-checks entry needs "id", "use" and "message"', at));
      return;
    }
    const check = raw as unknown as DataCheck;
    if (check.args !== undefined && !Array.isArray(check.args)) {
      this.diagnostics.push(diag('INVALID_SCHEMA', '"args" must be an array of expressions', `${at}/args`));
      return;
    }
    if (check.timeoutMs !== undefined && !(typeof check.timeoutMs === 'number' && check.timeoutMs > 0)) {
      this.diagnostics.push(diag('INVALID_SCHEMA', '"timeoutMs" must be a positive number', `${at}/timeoutMs`));
      return;
    }
    if (!this.checkNames.has(check.use)) {
      this.diagnostics.push(
        diag(
          'UNKNOWN_OPERATION',
          `Check "${check.use}" is not registered. Checks must be registered on the runtime explicitly.`,
          `${at}/use`,
        ),
      );
      return;
    }
    this.usedChecks.add(check.use);
    const args = (check.args ?? []).map((a, i) => this.compileExpression(a, `${at}/args/${i}`));
    const whenExpr = check.when !== undefined ? this.compileExpression(check.when, `${at}/when`) : undefined;
    const d = this.addDerivation('check', node, at, {
      check: {
        id: check.id,
        use: check.use,
        message: check.message,
        path: check.path ?? '0',
        timeoutMs: check.timeoutMs ?? 10_000,
        onError: check.onError === 'pass' ? 'pass' : 'fail',
        args: args.filter((a): a is CompiledExpr => a !== undefined),
        whenExpr,
      },
    });
    if (args.some((a) => a === undefined) || (check.when !== undefined && !whenExpr)) d.broken = true;
    for (const a of args) if (a && !this.resolveExprDeps(a, node, at, d.deps)) d.broken = true;
    if (whenExpr && !this.resolveExprDeps(whenExpr, node, at, d.deps)) d.broken = true;
  }

  private addRequiredDerivation(owner: number, c: ConditionalRequired): void {
    const n = this.nodes[owner];
    const d = this.addDerivation('required', owner, n.schemaPath, { required: c });
    d.deps.push({ node: owner, shared: n.wildcards });
  }

  private buildDependents(): Map<number, DependentRef[]> {
    const acc = new Map<number, Map<number, number>>();
    const add = (node: number, derivation: number, shared: number) => {
      let m = acc.get(node);
      if (!m) acc.set(node, (m = new Map()));
      const prev = m.get(derivation);
      m.set(derivation, prev === undefined ? shared : Math.min(prev, shared));
    };
    for (const d of this.derivations) {
      for (const e of d.deps) {
        add(e.node, d.id, e.shared);
        for (const a of this.ancestorsOf(e.node)) add(a, d.id, Math.min(e.shared, this.nodes[a].wildcards));
        for (const c of this.descendantsOf(e.node)) add(c, d.id, e.shared);
      }
    }
    const out = new Map<number, DependentRef[]>();
    for (const [node, m] of acc)
      out.set(
        node,
        [...m].map(([derivation, shared]) => ({ derivation, shared })),
      );
    return out;
  }

  /** Kahn's algorithm over computed derivations. Members of a cycle are disabled and reported together. */
  private rank(dependents: Map<number, DependentRef[]>): void {
    const computed = this.derivations.filter((d) => d.kind === 'computed');
    const indeg = new Map<number, number>(computed.map((d) => [d.id, 0]));
    const edges = new Map<number, number[]>();
    for (const d of computed) {
      const targets = (dependents.get(d.owner) ?? []).map((r) => r.derivation).filter((t) => indeg.has(t));
      const unique = [...new Set(targets)];
      edges.set(d.id, unique);
      for (const t of unique) indeg.set(t, indeg.get(t)! + 1);
    }
    const queue = computed.filter((d) => indeg.get(d.id) === 0).map((d) => d.id);
    let rank = 0;
    const done = new Set<number>();
    while (queue.length) {
      const next: number[] = [];
      for (const id of queue) {
        this.derivations[id].rank = rank;
        done.add(id);
        for (const t of edges.get(id) ?? []) {
          indeg.set(t, indeg.get(t)! - 1);
          if (indeg.get(t) === 0) next.push(t);
        }
      }
      queue.length = 0;
      queue.push(...next.sort((a, b) => a - b));
      rank++;
    }
    const cyclic = computed.filter((d) => !done.has(d.id));
    if (cyclic.length) {
      const where = cyclic.map((d) => this.nodes[d.owner].pointer || '/').join(', ');
      for (const d of cyclic) {
        d.broken = true;
        d.rank = rank;
        this.diagnostics.push(diag('CIRCULAR_DEPENDENCY', `Computed values depend on each other: ${where}`, d.at));
      }
      rank++;
    }
    for (const d of this.derivations) if (d.kind !== 'computed') d.rank = rank;
  }
}

/** WeakMap side table: selector → target template nodes, kept off the public plan shape. */
const selectorTargetsOf = new WeakMap<FormPlan, ReadonlyMap<CompiledSelector, readonly number[]>>();

export function selectorTargets(plan: FormPlan, sel: CompiledSelector): readonly number[] {
  return selectorTargetsOf.get(plan)?.get(sel) ?? [];
}

function requiredOf(schema: JsonSchema | undefined): string[] {
  const required = isPlainObject(schema) ? schema['required'] : undefined;
  return Array.isArray(required) ? required.filter((r): r is string => typeof r === 'string') : [];
}

/** Deep partial match of schema keywords: every member of `where` must be present with an equal (or partially matching) value. */
export function matchesWhere(schema: Readonly<Record<string, unknown>>, where: Readonly<Record<string, unknown>>): boolean {
  for (const k of Object.keys(where)) {
    if (!Object.hasOwn(schema, k)) return false;
    const want = where[k];
    const have = schema[k];
    if (isPlainObject(want)) {
      if (!isPlainObject(have) || !matchesWhere(have, want)) return false;
    } else if (!jsonEqual(have, want)) {
      return false;
    }
  }
  return true;
}

function refText(ref: RefPath): string {
  const p = ref.tokens.map((t) => '/' + escapeToken(t)).join('');
  return ref.up < 0 ? JSON.stringify(p) : JSON.stringify(`${ref.up}${p}`);
}

function dedupe(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const key = `${d.code}|${d.at}|${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Shared by the builder and the session: template or concrete tokens → plan node. */
export function resolveNode(nodes: readonly PlanNode[], tokens: readonly string[], from = 0): number | undefined {
  let id = from;
  for (const t of tokens) {
    let n = nodes[id];
    if (n.recursiveOf !== undefined) n = nodes[n.recursiveOf];
    let next: number | undefined;
    if (t === WILDCARD) next = n.wildcardChild;
    else next = n.children.get(t) ?? (isIndexToken(t) ? n.prefixItems[Number(t)] : undefined) ?? n.wildcardChild;
    if (next === undefined) return undefined;
    id = next;
  }
  return id;
}
