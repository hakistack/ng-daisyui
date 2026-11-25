import type { Condition, HiddenValuePolicy, JsonSchema, RuleEffect, UiElement, UiOptions } from '../contracts.js';
import { diag } from '../diagnostics.js';
import { isPlainObject } from '../json.js';
import { parsePointer } from '../pointer.js';
import type { PlanBuilder } from './compile.js';
import { resolveNode } from './compile.js';
import { WILDCARD, type PlanNode, type PlanUiCondition, type PlanUiElement, type PlanUiRule } from './types.js';

const EFFECTS = new Set<RuleEffect>(['SHOW', 'HIDE', 'ENABLE', 'DISABLE', 'READONLY', 'WRITABLE']);
const LAYOUTS = new Set(['VerticalLayout', 'HorizontalLayout', 'Group', 'Category', 'Categorization']);
const HIDDEN_POLICIES = new Set<HiddenValuePolicy>(['keep', 'clear', 'exclude']);

export interface CompiledUi {
  root: PlanUiElement;
  controls: PlanUiElement[];
  source: Readonly<UiElement>;
  generated: boolean;
}

/**
 * Converts a scope to data tokens relative to the context node. Accepts JSON Forms schema scopes
 * (`#/properties/a/items/properties/b`) and plain data pointers (`/a/0/b`, `''`).
 */
export function scopeToTokens(scope: string): string[] {
  if (scope === '#') return [];
  if (!scope.startsWith('#')) return parsePointer(scope);
  const raw = parsePointer(decodeURIComponent(scope.slice(1)));
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (t === 'properties' || t === 'prefixItems') out.push(raw[++i]);
    else if (t === 'items' || t === 'additionalProperties') out.push(WILDCARD);
    else if (t === 'patternProperties') {
      out.push(WILDCARD);
      i++;
    } else if (t === 'allOf' || t === 'anyOf' || t === 'oneOf' || t === 'dependentSchemas') i++;
    else if (t === 'then' || t === 'else') continue;
    else throw new Error(`Unsupported scope segment "${t}" in ${scope}`);
  }
  if (out.some((t) => t === undefined)) throw new Error(`Incomplete scope ${scope}`);
  return out;
}

export function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function schemaScope(nodes: readonly PlanNode[], from: number, to: number): string {
  const segments: string[] = [];
  for (let id = to; id !== from && id >= 0; id = nodes[id].parent) {
    const n = nodes[id];
    const parent = nodes[n.parent];
    if (n.key === WILDCARD) segments.unshift(parent.kind === 'array' ? 'items' : 'additionalProperties');
    else if (parent.kind === 'array') segments.unshift('prefixItems', n.key);
    else segments.unshift('properties', n.key.replace(/~/g, '~0').replace(/\//g, '~1'));
  }
  return segments.length ? `#/${segments.join('/')}` : '#';
}

/** Default UI: one control per leaf/array, groups for nested objects, in schema property order. */
export function generateUi(nodes: readonly PlanNode[], context: number): UiElement {
  const elementFor = (id: number): UiElement => {
    const n = nodes[id];
    if (n.kind === 'object' && n.computed === undefined && n.recursiveOf === undefined) {
      return { type: 'Group', label: n.title ?? humanize(n.key), elements: childrenOf(n) };
    }
    return { type: 'Control', scope: schemaScope(nodes, context, id) };
  };
  const childrenOf = (n: PlanNode): UiElement[] => [...n.children.values()].map(elementFor);
  const root = nodes[context];
  if (root.kind === 'object') return { type: 'VerticalLayout', elements: childrenOf(root) };
  return { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#' }] };
}

export function compileUi(b: PlanBuilder, input: UiElement | undefined): CompiledUi {
  const generated = input === undefined;
  const source = (input ??
    (b.nodes.length ? generateUi(b.nodes as readonly PlanNode[], 0) : { type: 'VerticalLayout', elements: [] })) as UiElement;
  const controls: PlanUiElement[] = [];
  let count = 0;

  const compileCondition = (c: unknown, context: number, at: string): PlanUiCondition | undefined => {
    if (!isPlainObject(c)) {
      b.diagnostics.push(diag('INVALID_UI_SCHEMA', 'A rule condition must be an object', at));
      return undefined;
    }
    const cond = c as unknown as Condition;
    if ('type' in cond && (cond.type === 'AND' || cond.type === 'OR')) {
      if (!Array.isArray(cond.conditions) || cond.conditions.length === 0) {
        b.diagnostics.push(diag('INVALID_UI_SCHEMA', `${cond.type} needs a non-empty "conditions" array`, at));
        return undefined;
      }
      const children = cond.conditions.map((x, i) => compileCondition(x, context, `${at}/conditions/${i}`));
      if (children.some((x) => x === undefined)) return undefined;
      return { kind: cond.type === 'AND' ? 'and' : 'or', children: children as PlanUiCondition[] };
    }
    if ('expr' in cond) {
      const expr = b.compileExpression(cond.expr, `${at}/expr`);
      const d = b.addDerivation('ui-expr', context, at, { expr });
      if (!expr || !b.resolveExprDeps(expr, context, at, d.deps)) d.broken = true;
      return { kind: 'derivation', derivation: d.id };
    }
    if ('scope' in cond && 'schema' in cond && typeof cond.scope === 'string') {
      let tokens: string[];
      try {
        tokens = scopeToTokens(cond.scope);
      } catch (e) {
        b.diagnostics.push(diag('INVALID_UI_SCHEMA', (e as Error).message, at));
        return undefined;
      }
      const scopeNode = resolveNode(b.nodes as readonly PlanNode[], tokens, context);
      if (scopeNode === undefined) {
        b.diagnostics.push(diag('UNKNOWN_PATH', `Rule scope ${cond.scope} does not match the data schema`, at));
        return undefined;
      }
      const d = b.addDerivation('ui-schema', context, at, {
        ui: {
          scopeNode,
          scopeTokens: Object.freeze(tokens),
          schema: cond.schema as JsonSchema,
          failWhenUndefined: cond.failWhenUndefined ?? true,
        },
      });
      d.deps.push({ node: scopeNode, shared: b.nodes[context].wildcards });
      return { kind: 'derivation', derivation: d.id };
    }
    b.diagnostics.push(diag('INVALID_UI_SCHEMA', 'Unsupported rule condition (use { scope, schema }, { expr } or AND/OR)', at));
    return undefined;
  };

  const compileRules = (el: UiElement, context: number, at: string): PlanUiRule[] => {
    const list = [
      ...(el.rule ? [{ rule: el.rule, at: `${at}/rule` }] : []),
      ...(el.rules ?? []).map((rule, i) => ({ rule, at: `${at}/rules/${i}` })),
    ];
    const out: PlanUiRule[] = [];
    for (const { rule, at: ruleAt } of list) {
      if (!isPlainObject(rule) || !EFFECTS.has(rule.effect)) {
        b.diagnostics.push(diag('INVALID_UI_SCHEMA', `Rule effect must be one of ${[...EFFECTS].join(', ')}`, ruleAt));
        continue;
      }
      const condition = compileCondition(rule.condition, context, `${ruleAt}/condition`);
      if (condition) out.push({ effect: rule.effect, condition });
    }
    return out;
  };

  const compile = (raw: unknown, context: number, at: string, inherited: HiddenValuePolicy): PlanUiElement | undefined => {
    if (++count > b.limits.maxUiElements) {
      if (count === b.limits.maxUiElements + 1)
        b.diagnostics.push(diag('LIMIT_EXCEEDED', `UI schema exceeds ${b.limits.maxUiElements} elements`, at));
      return undefined;
    }
    if (!isPlainObject(raw) || typeof raw['type'] !== 'string') {
      b.diagnostics.push(diag('INVALID_UI_SCHEMA', 'A UI element needs a "type"', at));
      return undefined;
    }
    const el = raw as unknown as UiElement;
    const options = (isPlainObject(el.options) ? el.options : {}) as UiOptions;
    if (options.hiddenValues !== undefined && !HIDDEN_POLICIES.has(options.hiddenValues)) {
      b.diagnostics.push(diag('INVALID_UI_SCHEMA', 'options.hiddenValues must be keep, clear or exclude', `${at}/options/hiddenValues`));
    }
    const hiddenValues = options.hiddenValues && HIDDEN_POLICIES.has(options.hiddenValues) ? options.hiddenValues : inherited;
    const id = typeof el.id === 'string' ? el.id : `ui:${at}`;
    const rules = compileRules(el, context, at);
    const base = { id, type: el.type, source: el, options, context, rules, hiddenValues };

    if (el.type === 'Control') {
      let node: number | undefined;
      try {
        node = typeof el.scope === 'string' ? resolveNode(b.nodes as readonly PlanNode[], scopeToTokens(el.scope), context) : undefined;
      } catch (e) {
        b.diagnostics.push(diag('INVALID_UI_SCHEMA', (e as Error).message, `${at}/scope`));
      }
      if (node === undefined)
        b.diagnostics.push(diag('UNKNOWN_PATH', `Control scope ${JSON.stringify(el.scope)} does not match the data schema`, `${at}/scope`));
      const n = node === undefined ? undefined : b.nodes[node];
      const label = el.label;
      const labelText =
        typeof label === 'string'
          ? label
          : isPlainObject(label) && typeof label.text === 'string'
            ? label.text
            : n
              ? (n.title ?? humanize(n.key))
              : undefined;
      const showLabel = label === false ? false : isPlainObject(label) ? label.show !== false : true;
      let detail: PlanUiElement | undefined;
      if (n?.kind === 'array' && n.wildcardChild !== undefined) {
        const item = n.wildcardChild;
        const detailSource = options.detail ?? generateUi(b.nodes as readonly PlanNode[], item);
        detail = compile(detailSource, item, `${at}/options/detail`, hiddenValues);
      }
      const control: PlanUiElement = { ...base, label: labelText, showLabel, node, elements: [], detail };
      controls.push(control);
      return control;
    }
    if (el.type === 'Label') return { ...base, text: typeof el.text === 'string' ? el.text : '', showLabel: false, elements: [] };
    if (!LAYOUTS.has(el.type)) {
      b.diagnostics.push(diag('INVALID_UI_SCHEMA', `Unknown UI element type "${el.type}"`, at));
      return undefined;
    }
    const elements = Array.isArray((el as { elements?: unknown }).elements) ? (el as { elements: unknown[] }).elements : [];
    if (el.type === 'Categorization') {
      elements.forEach((child, i) => {
        if (!isPlainObject(child) || (child['type'] !== 'Category' && child['type'] !== 'Categorization')) {
          b.diagnostics.push(
            diag('INVALID_UI_SCHEMA', 'Categorization elements must be Category or Categorization', `${at}/elements/${i}`),
          );
        }
      });
    }
    const children = elements
      .map((child, i) => compile(child, context, `${at}/elements/${i}`, hiddenValues))
      .filter((x): x is PlanUiElement => !!x);
    const label = 'label' in el && typeof el.label === 'string' ? el.label : undefined;
    return { ...base, label, showLabel: label !== undefined, elements: children };
  };

  const root = compile(source, 0, '', 'keep') ?? {
    id: 'ui:',
    type: 'VerticalLayout' as const,
    source,
    options: {},
    context: 0,
    rules: [],
    showLabel: false,
    elements: [],
    hiddenValues: 'keep' as const,
  };
  return { root, controls, source, generated };
}
