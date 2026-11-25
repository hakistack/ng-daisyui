import type { JsonType } from '../contracts.js';
import { diag, type Diagnostic } from '../diagnostics.js';
import type { PlanNode, PlanUiElement } from '../plan/types.js';

/**
 * Declarative, serializable widget tester (JSON Forms' ranked testers, without code). Every listed condition must
 * hold; the highest `rank` wins; ties go to the earliest registration.
 */
export interface WidgetTester {
  /** Matches `options.widget` exactly. */
  readonly widget?: string;
  readonly schemaType?: JsonType | readonly JsonType[];
  readonly format?: string;
  /** Location has `enum` or `oneOf`/`anyOf` of `const`s. */
  readonly hasOptions?: boolean;
  /** Array whose items are enumerated options (multi-select). */
  readonly optionArray?: boolean;
  readonly computed?: boolean;
  readonly rank: number;
}

export interface WidgetRegistration {
  readonly id: string;
  readonly test: WidgetTester;
}

export interface WidgetResolution {
  readonly widget: string;
  readonly diagnostics: readonly Diagnostic[];
}

export interface WidgetRegistry {
  resolve(element: PlanUiElement, node: PlanNode | undefined, nodes: readonly PlanNode[]): WidgetResolution;
  register(registration: WidgetRegistration): WidgetRegistry;
  has(id: string): boolean;
  readonly registrations: readonly WidgetRegistration[];
}

/** Semantic widget ids every adapter should implement. Adapters may register more. */
export const DEFAULT_WIDGETS: readonly WidgetRegistration[] = Object.freeze([
  { id: 'json', test: { rank: 0 } },
  { id: 'text', test: { schemaType: 'string', rank: 1 } },
  { id: 'number', test: { schemaType: 'number', rank: 1 } },
  { id: 'integer', test: { schemaType: 'integer', rank: 1.5 } },
  { id: 'checkbox', test: { schemaType: 'boolean', rank: 1 } },
  { id: 'group', test: { schemaType: 'object', rank: 1 } },
  { id: 'array', test: { schemaType: 'array', rank: 1 } },
  { id: 'email', test: { schemaType: 'string', format: 'email', rank: 2 } },
  { id: 'url', test: { schemaType: 'string', format: 'uri', rank: 2 } },
  { id: 'date', test: { schemaType: 'string', format: 'date', rank: 2 } },
  { id: 'datetime', test: { schemaType: 'string', format: 'date-time', rank: 2 } },
  { id: 'time', test: { schemaType: 'string', format: 'time', rank: 2 } },
  { id: 'select', test: { hasOptions: true, rank: 3 } },
  { id: 'multiselect', test: { optionArray: true, rank: 3 } },
  { id: 'output', test: { computed: true, rank: 4 } },
  { id: 'textarea', test: { widget: 'textarea', rank: 10 } },
  { id: 'password', test: { widget: 'password', rank: 10 } },
  { id: 'radio', test: { widget: 'radio', rank: 10 } },
  { id: 'toggle', test: { widget: 'toggle', rank: 10 } },
  { id: 'range', test: { widget: 'range', rank: 10 } },
  { id: 'color', test: { widget: 'color', rank: 10 } },
  { id: 'tel', test: { widget: 'tel', rank: 10 } },
]);

export interface OptionItem {
  readonly value: unknown;
  readonly label: string;
}

/** Enumerated options of a location: `enum`, or `oneOf`/`anyOf` whose members are `{ const, title? }`. */
export function optionsOf(node: PlanNode | undefined): OptionItem[] | undefined {
  if (!node) return undefined;
  if (node.enumValues) return node.enumValues.map((v) => ({ value: v, label: v === null ? '' : String(v) }));
  for (const key of ['oneOf', 'anyOf'] as const) {
    const list = node.schema[key];
    if (Array.isArray(list) && list.length && list.every((s) => typeof s === 'object' && s !== null && 'const' in s)) {
      return list.map((s) => {
        const o = s as { const: unknown; title?: string };
        return { value: o.const, label: o.title ?? String(o.const) };
      });
    }
  }
  return undefined;
}

function matches(test: WidgetTester, element: PlanUiElement, node: PlanNode | undefined, nodes: readonly PlanNode[]): boolean {
  if (test.widget !== undefined && element.options.widget !== test.widget) return false;
  if (test.schemaType !== undefined) {
    const wanted = Array.isArray(test.schemaType) ? test.schemaType : [test.schemaType as JsonType];
    const types = node?.types.filter((t) => t !== 'null') ?? [];
    if (!types.some((t) => wanted.includes(t) || (t === 'integer' && wanted.includes('number') && !wanted.includes('integer'))))
      return false;
  }
  if (test.format !== undefined && node?.format !== test.format) return false;
  if (test.hasOptions && !optionsOf(node)) return false;
  if (test.optionArray) {
    const item = node?.kind === 'array' && node.wildcardChild !== undefined ? nodes[node.wildcardChild] : undefined;
    if (!item || !optionsOf(item)) return false;
  }
  if (test.computed !== undefined && (node?.computed !== undefined) !== test.computed) return false;
  return true;
}

/**
 * Resolution order: explicit `options.widget` (when registered) → best-ranked type/format match → `json`. An
 * explicit widget that nobody registered yields an `UNKNOWN_WIDGET` warning and the type-based fallback, so the
 * control still renders safely.
 */
export function createWidgetRegistry(registrations: readonly WidgetRegistration[] = DEFAULT_WIDGETS): WidgetRegistry {
  const list = [...registrations];
  const registry: WidgetRegistry = {
    registrations: list,
    has: (id) => list.some((r) => r.id === id),
    register(registration) {
      return createWidgetRegistry([...list.filter((r) => r.id !== registration.id), registration]);
    },
    resolve(element, node, nodes) {
      const diagnostics: Diagnostic[] = [];
      const explicit = element.options.widget;
      if (typeof explicit === 'string') {
        if (list.some((r) => r.id === explicit)) return { widget: explicit, diagnostics };
        diagnostics.push(
          diag('UNKNOWN_WIDGET', `Widget "${explicit}" is not registered; using the default for this location`, element.id, 'warning'),
        );
      }
      let best: WidgetRegistration | undefined;
      for (const r of list) {
        if (!matches(r.test, element, node, nodes)) continue;
        if (!best || r.test.rank > best.test.rank) best = r;
      }
      return { widget: best?.id ?? 'json', diagnostics };
    },
  };
  return registry;
}
