import type { UiOptions } from '../contracts.js';
import { FormspecError } from '../diagnostics.js';
import type { JsonValue } from '../json.js';
import type { PlanUiElement } from '../plan/types.js';
import { formatPointer } from '../pointer.js';
import { optionsOf } from '../render/widgets.js';
import type { FormSession } from '../session/session.js';

export const REVIEW_STEP = '__review__';

export interface WalkOptions {
  /** Id of the Categorization that defines the steps. Default: the first one in the UI schema, else top-level elements. */
  categorization?: string;
  /** `guided`: forward only through valid steps. `free`: any visible step at any time. Default `guided`. */
  navigation?: 'guided' | 'free';
  /** `priority` sorts steps by `options.priority` (stable); default `document`. */
  order?: 'document' | 'priority';
  /** Append a review step. Default `true`. */
  review?: boolean;
}

export type StepStatus = 'untouched' | 'incomplete' | 'invalid' | 'complete';

export interface WalkStep {
  readonly id: string;
  readonly label: string;
  readonly options: Readonly<UiOptions>;
  readonly review: boolean;
  readonly enabled: boolean;
  readonly status: StepStatus;
  readonly issueCount: number;
  /** Top-level data pointers presented by the step (array controls count once). */
  readonly fields: readonly string[];
  readonly filled: number;
}

export interface SummaryItem {
  readonly pointer: string;
  readonly label: string;
  readonly value: JsonValue | undefined;
  readonly display: string;
}

export interface WalkState {
  readonly current: string;
  readonly visited: readonly string[];
}

interface StepDef {
  element?: PlanUiElement;
  id: string;
  label: string;
  options: Readonly<UiOptions>;
  controls: { element: PlanUiElement; pointer: string }[];
  index: number;
}

function findCategorization(el: PlanUiElement, id?: string): PlanUiElement | undefined {
  if (el.type === 'Categorization' && (id === undefined || el.id === id)) return el;
  for (const c of el.elements) {
    const found = findCategorization(c, id);
    if (found) return found;
  }
  return undefined;
}

function collectControls(el: PlanUiElement, out: PlanUiElement[]): void {
  if (el.type === 'Control') {
    out.push(el);
    return;
  }
  for (const c of el.elements) collectControls(c, out);
}

function display(value: unknown, choices: ReturnType<typeof optionsOf>): string {
  if (value === undefined || value === null) return '';
  const label = (v: unknown) => choices?.find((c) => JSON.stringify(c.value) === JSON.stringify(v))?.label ?? String(v);
  if (Array.isArray(value))
    return value.every((v) => v === null || typeof v !== 'object') ? value.map(label).join(', ') : `${value.length}`;
  if (typeof value === 'object') return '';
  return label(value);
}

/**
 * Guided / free walk over a session's Categorization (or top-level elements). Shares the session: data,
 * validation, computed values and output are the same as the form view; switching views never copies state.
 */
export class FormWalk {
  private readonly defs: StepDef[];
  private currentId: string;
  private readonly visited = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;
  readonly navigation: 'guided' | 'free';

  constructor(
    readonly session: FormSession,
    options: WalkOptions = {},
  ) {
    this.navigation = options.navigation ?? 'guided';
    const ui = session.plan.ui;
    const cat = findCategorization(ui, options.categorization);
    if (options.categorization && !cat)
      throw new FormspecError('INVALID_UI_SCHEMA', `No Categorization with id "${options.categorization}"`);
    const sources = cat ? flattenCategories(cat) : ui.elements;
    this.defs = sources.map((el, index) => {
      const controls: PlanUiElement[] = [];
      collectControls(el, controls);
      return {
        element: el,
        id: el.id,
        label: el.label ?? `Step ${index + 1}`,
        options: el.options,
        index,
        controls: controls
          .filter((c) => c.node !== undefined && session.plan.nodes[c.node].wildcards === 0)
          .map((c) => ({ element: c, pointer: session.plan.nodes[c.node!].pointer })),
      };
    });
    if (options.order === 'priority') {
      this.defs.sort((a, b) => (a.options.priority ?? Infinity) - (b.options.priority ?? Infinity) || a.index - b.index);
    }
    if (options.review ?? true) this.defs.push({ id: REVIEW_STEP, label: 'Review', options: {}, controls: [], index: this.defs.length });
    if (this.defs.length === 0) throw new FormspecError('INVALID_UI_SCHEMA', 'The UI schema has no elements to walk through');
    this.currentId = this.defs[0].id;
    this.visited.add(this.currentId);
    this.unsubscribe = session.subscribe(() => this.emit());
  }

  /** Visible steps (steps hidden by rules are skipped: conditional steps). */
  steps(): WalkStep[] {
    const issues = this.session.issues();
    return this.visibleDefs().map((d) => {
      const fields = d.controls.map((c) => c.pointer);
      const issueCount = issues.filter((i) => fields.some((f) => i.pointer === f || i.pointer.startsWith(f + '/'))).length;
      const filled = fields.filter((f) => this.session.get(f) !== undefined).length;
      const touched = fields.some((f) => this.session.isTouched(f));
      const seen = this.visited.has(d.id) && d.id !== this.currentId;
      const status: StepStatus =
        d.id === REVIEW_STEP
          ? 'untouched'
          : issueCount === 0
            ? seen || filled > 0 || fields.length === 0
              ? 'complete'
              : 'untouched'
            : seen || touched
              ? 'invalid'
              : 'incomplete';
      const enabled = d.element ? this.session.elementState(d.element, []).enabled : true;
      return { id: d.id, label: d.label, options: d.options, review: d.id === REVIEW_STEP, enabled, status, issueCount, fields, filled };
    });
  }

  get current(): WalkStep {
    const steps = this.steps();
    return steps.find((s) => s.id === this.currentId) ?? steps[0];
  }

  get index(): number {
    return Math.max(
      0,
      this.visibleDefs().findIndex((d) => d.id === this.currentId),
    );
  }

  get isFirst(): boolean {
    return this.index === 0;
  }

  get isLast(): boolean {
    return this.index === this.visibleDefs().length - 1;
  }

  /** Marks the current step's fields as touched and moves on. Guided mode refuses while the step has issues. */
  next(): { ok: boolean; issueCount: number } {
    const step = this.current;
    for (const f of step.fields) this.session.touch(f);
    const issueCount = this.steps().find((s) => s.id === step.id)?.issueCount ?? 0;
    if (this.navigation === 'guided' && issueCount > 0) {
      this.emit();
      return { ok: false, issueCount };
    }
    const defs = this.visibleDefs();
    const i = defs.findIndex((d) => d.id === step.id);
    if (i < defs.length - 1) this.move(defs[i + 1].id);
    return { ok: true, issueCount };
  }

  previous(): boolean {
    const defs = this.visibleDefs();
    const i = defs.findIndex((d) => d.id === this.currentId);
    if (i <= 0) return false;
    this.move(defs[i - 1].id);
    return true;
  }

  canGoTo(id: string): boolean {
    const steps = this.steps();
    const target = steps.findIndex((s) => s.id === id);
    if (target < 0 || !steps[target].enabled) return false;
    if (this.navigation === 'free') return true;
    return steps.slice(0, target).every((s) => s.issueCount === 0 && (this.visited.has(s.id) || s.status === 'complete'));
  }

  goTo(id: string): boolean {
    if (!this.canGoTo(id)) return false;
    this.move(id);
    return true;
  }

  progress(): { completed: number; total: number; percent: number } {
    const steps = this.steps().filter((s) => !s.review);
    const completed = steps.filter((s) => s.status === 'complete').length;
    return { completed, total: steps.length, percent: steps.length ? Math.round((100 * completed) / steps.length) : 100 };
  }

  /** Review data: every presented field of every visible step, with a display string (option labels resolved). */
  summary(): { step: WalkStep; items: SummaryItem[] }[] {
    const steps = this.steps();
    return this.visibleDefs()
      .filter((d) => d.id !== REVIEW_STEP)
      .map((d) => ({
        step: steps.find((s) => s.id === d.id)!,
        items: d.controls
          .filter((c) => this.session.field(c.pointer).visible)
          .map((c) => {
            const node = this.session.plan.nodes[c.element.node!];
            const value = this.session.get(c.pointer);
            return { pointer: c.pointer, label: c.element.label ?? c.pointer, value, display: display(value, optionsOf(node)) };
          }),
      }));
  }

  get canSubmit(): boolean {
    return this.session.validate().valid;
  }

  state(): WalkState {
    return { current: this.currentId, visited: [...this.visited] };
  }

  restore(state: WalkState): void {
    if (!this.defs.some((d) => d.id === state.current)) throw new FormspecError('INVALID_SNAPSHOT', `Unknown step "${state.current}"`);
    this.visited.clear();
    for (const v of state.visited) if (this.defs.some((d) => d.id === v)) this.visited.add(v);
    this.move(state.current);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unsubscribe();
    this.listeners.clear();
  }

  private visibleDefs(): StepDef[] {
    return this.defs.filter((d) => !d.element || this.session.elementState(d.element, []).visible);
  }

  private move(id: string): void {
    this.currentId = id;
    this.visited.add(id);
    this.emit();
  }

  private emit(): void {
    if (!this.visibleDefs().some((d) => d.id === this.currentId)) {
      const first = this.visibleDefs()[0];
      if (first) this.currentId = first.id;
    }
    for (const l of [...this.listeners]) l();
  }
}

function flattenCategories(cat: PlanUiElement): PlanUiElement[] {
  return cat.elements.flatMap((c) => (c.type === 'Categorization' ? flattenCategories(c) : [c]));
}

export function createWalk(session: FormSession, options?: WalkOptions): FormWalk {
  return new FormWalk(session, options);
}

/** Pointer helper for adapters: concrete pointer of a top-level control element. */
export function controlPointer(session: FormSession, element: PlanUiElement): string | undefined {
  return element.node === undefined ? undefined : formatPointer(session.plan.nodes[element.node].template);
}
