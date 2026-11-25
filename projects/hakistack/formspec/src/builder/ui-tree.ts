import type { UiElement } from '../contracts.js';
import { isPlainObject } from '../json.js';
import { WILDCARD } from '../plan/types.js';
import { scopeToTokens } from '../plan/ui.js';
import { placeKeyIn, type Path } from './json-edit.js';

/** Element types that hold children in `elements`. */
export const CONTAINER_TYPES: ReadonlySet<string> = new Set(['VerticalLayout', 'HorizontalLayout', 'Group', 'Category', 'Categorization']);

/** One UI element of a document, with where it sits and which data it is bound to. */
export interface UiEntry {
  readonly element: Readonly<Record<string, unknown>>;
  readonly id?: string;
  readonly type?: string;
  /** Path inside the UI schema (`['elements', '0', 'options', 'detail']`). */
  readonly path: Path;
  /** Element that owns this one through `elements` (layouts) or `options.detail` (array controls). */
  readonly parent?: UiEntry;
  /** Position in the parent's `elements`; absent for the root and for `options.detail`. */
  readonly index?: number;
  /** True for the `options.detail` layout of an array control. */
  readonly isDetail: boolean;
  /** Data template tokens of the element's data context (`[]` at the root, `['items', '*']` inside a detail). */
  readonly context: readonly string[] | null;
  /** Controls: absolute data template tokens of the scope (`null` when the scope cannot be parsed). */
  readonly target?: readonly string[] | null;
  /** Data location the element lives and dies with: its own target for controls, else the enclosing control's. */
  readonly host: readonly string[] | null;
}

export function scopeTarget(scope: unknown, context: readonly string[] | null): string[] | null {
  if (typeof scope !== 'string' || context === null) return null;
  try {
    return [...context, ...scopeToTokens(scope)];
  } catch {
    return null;
  }
}

/** Pre-order walk over layouts' `elements` and array controls' `options.detail`. Return `false` to skip children. */
export function walkUi(ui: unknown, visit: (entry: UiEntry) => void | false): void {
  const go = (raw: unknown, path: string[], parent: UiEntry | undefined, index: number | undefined, isDetail: boolean): void => {
    if (!isPlainObject(raw)) return;
    const type = typeof raw['type'] === 'string' ? raw['type'] : undefined;
    let context: readonly string[] | null;
    if (!parent) context = [];
    else if (isDetail) context = parent.target ? [...parent.target, WILDCARD] : null;
    else context = parent.context;
    const target = type === 'Control' ? scopeTarget(raw['scope'], context) : undefined;
    const host = type === 'Control' ? (target ?? null) : isDetail ? (parent?.target ?? null) : (parent?.host ?? null);
    const entry: UiEntry = {
      element: raw,
      id: typeof raw['id'] === 'string' ? raw['id'] : undefined,
      type,
      path,
      parent,
      index,
      isDetail,
      context,
      target,
      host,
    };
    if (visit(entry) === false) return;
    const elements = raw['elements'];
    if (Array.isArray(elements)) elements.forEach((child, i) => go(child, [...path, 'elements', String(i)], entry, i, false));
    const options = raw['options'];
    if (type === 'Control' && isPlainObject(options) && options['detail'] !== undefined) {
      go(options['detail'], [...path, 'options', 'detail'], entry, undefined, true);
    }
  };
  go(ui, [], undefined, undefined, false);
}

export function uiEntries(ui: unknown): UiEntry[] {
  const out: UiEntry[] = [];
  walkUi(ui, (e) => {
    out.push(e);
  });
  return out;
}

export function findUiElement(ui: unknown, id: string): UiEntry | undefined {
  let found: UiEntry | undefined;
  walkUi(ui, (e) => {
    if (found) return false;
    if (e.id === id) found = e;
    return undefined;
  });
  return found;
}

export function collectIds(ui: unknown): Set<string> {
  const ids = new Set<string>();
  walkUi(ui, (e) => {
    if (e.id !== undefined) ids.add(e.id);
  });
  return ids;
}

const GENERATED = /^el-(0|[1-9][0-9]*)$/;

function idGenerator(taken: Iterable<string>): () => string {
  let max = 0;
  const all = new Set(taken);
  for (const id of all) {
    const m = GENERATED.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return () => {
    let id: string;
    do id = `el-${++max}`;
    while (all.has(id));
    all.add(id);
    return id;
  };
}

/**
 * Gives every UI element without an id (or with an id already used earlier in document order) a stable id
 * `el-<n>`, numbered after the highest existing `el-<n>`. Returns the input unchanged when nothing is missing.
 */
export function ensureIds(ui: UiElement): UiElement {
  const result = assignIds(ui, new Set(), false);
  return result.element as UiElement;
}

/**
 * Assigns ids inside a subtree about to be inserted next to `reserved` ids. With `strict`, an explicit id that
 * collides with a reserved id or repeats inside the subtree is an error instead of being replaced.
 */
export function assignIds(element: unknown, reserved: ReadonlySet<string>, strict: boolean): { element: unknown; error?: string } {
  const seen = new Set<string>();
  const fix: Path[] = [];
  const explicit: string[] = [];
  let error: string | undefined;
  walkUi(element, (e) => {
    const raw = e.element['id'];
    if (typeof raw === 'string' && raw !== '' && !reserved.has(raw) && !seen.has(raw)) {
      seen.add(raw);
      explicit.push(raw);
      return;
    }
    if (strict && raw !== undefined) error ??= `UI element id ${JSON.stringify(raw)} is already used or invalid`;
    fix.push(e.path);
  });
  if (error) return { element, error };
  if (fix.length === 0) return { element };
  const next = idGenerator([...reserved, ...explicit]);
  let out = element;
  for (const path of fix) out = placeKeyIn(out, path, 'id', next(), 0);
  return { element: out };
}

/** Copy of a UI subtree without any `id` (for duplicating elements before re-inserting them). */
export function stripIds(element: UiElement): UiElement {
  const strip = (v: unknown, isElement: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => strip(x, isElement));
    if (!isPlainObject(v)) return v;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      if (isElement && k === 'id') continue;
      if (isElement && k === 'elements') out[k] = strip(v[k], true);
      else if (isElement && k === 'options' && isPlainObject(v[k])) {
        const opts = v[k] as Record<string, unknown>;
        const copy: Record<string, unknown> = {};
        for (const ok of Object.keys(opts)) copy[ok] = ok === 'detail' ? strip(opts[ok], true) : opts[ok];
        out[k] = copy;
      } else out[k] = v[k];
    }
    return out;
  };
  return strip(element, true) as UiElement;
}

/** True when `inner` is `outer` or sits below it. */
export function isWithin(inner: Path, outer: Path): boolean {
  return outer.length <= inner.length && outer.every((t, i) => inner[i] === t);
}
