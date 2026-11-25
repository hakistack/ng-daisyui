import type { JsonType, UiOptions } from '../contracts.js';
import type { Diagnostic } from '../diagnostics.js';
import type { JsonValue } from '../json.js';
import type { PlanUiElement } from '../plan/types.js';
import { formatPointer } from '../pointer.js';
import type { FormSession } from '../session/session.js';
import type { ValidationIssue } from '../validation/types.js';
import { createWidgetRegistry, optionsOf, type OptionItem, type WidgetRegistry } from './widgets.js';

interface RenderBase {
  /** UI element id plus the concrete data context, unique within one tree (`el-3@/items/0`). */
  readonly key: string;
  readonly elementId: string;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly readOnly: boolean;
}

export interface ControlRender extends RenderBase {
  readonly kind: 'control';
  readonly pointer: string;
  readonly widget: string;
  readonly label?: string;
  readonly showLabel: boolean;
  readonly description?: string;
  readonly options: Readonly<UiOptions>;
  readonly types: readonly JsonType[];
  readonly format?: string;
  readonly choices?: readonly OptionItem[];
  readonly value: JsonValue | undefined;
  readonly required: boolean;
  readonly computed: boolean;
  readonly dirty: boolean;
  readonly touched: boolean;
  readonly issues: readonly ValidationIssue[];
  /** An async check reporting at this location is running. */
  readonly checking: boolean;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
}

export interface ArrayItemRender {
  readonly index: number;
  readonly pointer: string;
  readonly content: RenderNode;
}

export interface ArrayRender extends Omit<ControlRender, 'kind'> {
  readonly kind: 'array';
  readonly items: readonly ArrayItemRender[];
  readonly canAdd: boolean;
  readonly canRemove: boolean;
}

export interface LayoutRender extends RenderBase {
  readonly kind: 'layout';
  readonly type: 'VerticalLayout' | 'HorizontalLayout' | 'Group';
  readonly label?: string;
  readonly options: Readonly<UiOptions>;
  readonly children: readonly RenderNode[];
}

export interface CategoryRender extends RenderBase {
  readonly kind: 'category';
  readonly label: string;
  readonly options: Readonly<UiOptions>;
  readonly issueCount: number;
  readonly children: readonly RenderNode[];
}

export interface CategorizationRender extends RenderBase {
  readonly kind: 'categorization';
  readonly label?: string;
  readonly variant: NonNullable<UiOptions['variant']>;
  readonly options: Readonly<UiOptions>;
  readonly categories: readonly (CategoryRender | CategorizationRender)[];
}

export interface LabelRender extends RenderBase {
  readonly kind: 'label';
  readonly text: string;
}

/** A control whose scope does not resolve: rendered as a safe placeholder, never dropped silently. */
export interface InvalidRender extends RenderBase {
  readonly kind: 'invalid';
  readonly message: string;
}

export type RenderNode = ControlRender | ArrayRender | LayoutRender | CategoryRender | CategorizationRender | LabelRender | InvalidRender;

export interface RenderOptions {
  widgets?: WidgetRegistry;
  /** Keep hidden elements in the tree (with `visible: false`). Default `false`: hidden elements are omitted. */
  includeHidden?: boolean;
}

export interface RenderResult {
  readonly root: RenderNode;
  readonly diagnostics: readonly Diagnostic[];
}

/** Concrete data context of an element: `base` truncated to the element's context template. */
function contextOf(session: FormSession, element: PlanUiElement, base: readonly string[]): string[] {
  return base.slice(0, session.plan.nodes[element.context].template.length);
}

/**
 * Builds the semantic render tree of a session's current state. Pure projection: no validation, calculation or
 * rule logic lives here — it only reads the session.
 */
export function renderTree(session: FormSession, options: RenderOptions = {}): RenderResult {
  const diagnostics: Diagnostic[] = [];
  const root = renderElement(session, session.plan.ui, [], options, diagnostics);
  return { root: root ?? emptyRoot(session), diagnostics };
}

function emptyRoot(session: FormSession): LayoutRender {
  return {
    kind: 'layout',
    type: 'VerticalLayout',
    key: session.plan.ui.id,
    elementId: session.plan.ui.id,
    visible: true,
    enabled: true,
    readOnly: false,
    options: {},
    children: [],
  };
}

/** Renders one UI element at a concrete data context. Adapters use it to (re)build subtrees. */
export function renderElement(
  session: FormSession,
  element: PlanUiElement,
  base: readonly string[],
  options: RenderOptions = {},
  diagnostics: Diagnostic[] = [],
): RenderNode | undefined {
  const widgets = options.widgets ?? defaultRegistry;
  const ctx = contextOf(session, element, base);
  const state = session.elementState(element, ctx);
  if (!state.visible && !options.includeHidden) return undefined;
  const key = `${element.id}@${formatPointer(ctx)}`;
  const common = { key, elementId: element.id, visible: state.visible, enabled: state.enabled, readOnly: state.readOnly };
  const children = (list: readonly PlanUiElement[]) =>
    list.map((c) => renderElement(session, c, ctx, options, diagnostics)).filter((x): x is RenderNode => x !== undefined);

  switch (element.type) {
    case 'Label':
      return { ...common, kind: 'label', text: element.text ?? '' };
    case 'VerticalLayout':
    case 'HorizontalLayout':
    case 'Group':
      return {
        ...common,
        kind: 'layout',
        type: element.type,
        label: element.label,
        options: element.options,
        children: children(element.elements),
      };
    case 'Category': {
      const kids = children(element.elements);
      return {
        ...common,
        kind: 'category',
        label: element.label ?? '',
        options: element.options,
        issueCount: countIssues(kids),
        children: kids,
      };
    }
    case 'Categorization':
      return {
        ...common,
        kind: 'categorization',
        label: element.label,
        variant: element.options.variant ?? 'tabs',
        options: element.options,
        categories: children(element.elements).filter(
          (c): c is CategoryRender | CategorizationRender => c.kind === 'category' || c.kind === 'categorization',
        ),
      };
    case 'Control':
      return renderControl(session, element, ctx, common, widgets, options, diagnostics);
  }
}

const defaultRegistry = createWidgetRegistry();

function renderControl(
  session: FormSession,
  element: PlanUiElement,
  ctx: readonly string[],
  common: RenderBase,
  widgets: WidgetRegistry,
  options: RenderOptions,
  diagnostics: Diagnostic[],
): RenderNode {
  if (element.node === undefined) {
    return { ...common, kind: 'invalid', message: `Unresolved scope ${JSON.stringify((element.source as { scope?: string }).scope)}` };
  }
  const nodes = session.plan.nodes;
  const node = nodes[element.node];
  const tokens = [...ctx, ...node.template.slice(ctx.length)];
  const pointer = formatPointer(tokens);
  const field = session.field(pointer);
  const resolution = widgets.resolve(element, node, nodes);
  diagnostics.push(...resolution.diagnostics);
  const s = node.schema;
  const base = {
    ...common,
    visible: common.visible && field.visible,
    enabled: common.enabled && field.enabled,
    readOnly: common.readOnly || field.readOnly,
    pointer,
    widget: resolution.widget,
    label: element.label,
    showLabel: element.showLabel,
    description: node.description,
    options: element.options,
    types: node.types,
    format: node.format,
    choices:
      optionsOf(node) ?? (node.kind === 'array' && node.wildcardChild !== undefined ? optionsOf(nodes[node.wildcardChild]) : undefined),
    value: field.value,
    required: field.required,
    computed: field.computed,
    dirty: field.dirty,
    touched: field.touched,
    issues: field.issues,
    checking: session.checkStatus(pointer).running > 0,
    minimum: typeof s.minimum === 'number' ? s.minimum : undefined,
    maximum: typeof s.maximum === 'number' ? s.maximum : undefined,
    minLength: typeof s.minLength === 'number' ? s.minLength : undefined,
    maxLength: typeof s.maxLength === 'number' ? s.maxLength : undefined,
  };
  if (node.kind === 'array' && element.detail && resolution.widget === 'array') {
    const list = Array.isArray(field.value) ? field.value : [];
    const items: ArrayItemRender[] = [];
    list.forEach((_, index) => {
      const itemTokens = [...tokens, String(index)];
      const content = renderElement(
        session,
        element.detail!,
        itemTokens,
        { ...options, includeHidden: options.includeHidden },
        diagnostics,
      );
      if (content) items.push({ index, pointer: formatPointer(itemTokens), content });
    });
    const maxItems = typeof s.maxItems === 'number' ? s.maxItems : Infinity;
    const minItems = typeof s.minItems === 'number' ? s.minItems : 0;
    const writable = base.enabled && !base.readOnly;
    return { ...base, kind: 'array', items, canAdd: writable && list.length < maxItems, canRemove: writable && list.length > minItems };
  }
  return { ...base, kind: 'control' };
}

function countIssues(nodes: readonly RenderNode[]): number {
  let n = 0;
  for (const node of nodes) {
    if (node.kind === 'control') n += node.issues.length;
    else if (node.kind === 'array') n += node.issues.length + countIssues(node.items.map((i) => i.content));
    else if (node.kind === 'layout' || node.kind === 'category') n += countIssues(node.children);
    else if (node.kind === 'categorization') n += countIssues(node.categories);
  }
  return n;
}
