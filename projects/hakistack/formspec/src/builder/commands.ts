import type { FormManifest, JsonSchema, RuleEffect, UiControl, UiElement, UiRule } from '../contracts.js';
import { diag, FormspecError, hasErrors, type Diagnostic } from '../diagnostics.js';
import { compileExpr, type Expr } from '../expr/ast.js';
import { hasOwnKey, isPlainObject, type JsonValue } from '../json.js';
import { resolveLimits, type FormspecLimits } from '../limits.js';
import { formatPointer, isForbiddenSegment, isIndexToken, parsePointer } from '../pointer.js';
import { compileForm } from '../plan/compile.js';
import { WILDCARD } from '../plan/types.js';
import type { BuilderDocument } from './document.js';
import {
  applyPatch,
  clamp,
  deepFreeze,
  diffJson,
  getIn,
  insertIn,
  placeKeyIn,
  sameJson,
  setIn,
  toStrictJson,
  type Path,
  type PatchOp,
} from './json-edit.js';
import {
  collectReferences,
  isInternal,
  matchReferences,
  parseScope,
  renameReferences,
  scopeFor,
  toReference,
  type RawRef,
} from './references.js';
import { coversTokens, locateField, type FieldLocation } from './schema-tree.js';
import { assignIds, CONTAINER_TYPES, collectIds, findUiElement, uiEntries, isWithin, type UiEntry } from './ui-tree.js';

// ── Command shapes (plain, serializable data) ─────────────────────────────────────────────────

/** A UI element to insert. A `Control` template may omit `scope`: `addField` computes it. */
export type UiElementTemplate = UiElement | (Omit<UiControl, 'scope'> & { scope?: string });

export type ManifestPatch = { [K in Exclude<keyof FormManifest, 'schema' | 'uiSchema'>]?: FormManifest[K] };

/** Adds property `key` to the object at data pointer `parent` (`''` = root, `/list/*` = array item objects). */
export interface AddFieldCommand {
  type: 'addField';
  parent: string;
  key: string;
  schema: JsonSchema;
  /** Position among the parent's properties (default: last). */
  index?: number;
  /** Also list the key in the parent's `required`. */
  required?: boolean;
  /** Also insert a UI element into container `container` (an element id). Controls get their scope computed. */
  ui?: { container: string; index?: number; element?: UiElementTemplate };
}

/**
 * Removes a property. Its UI controls and the parent's `required` entries always go with it. `refuse` (default)
 * fails with an error listing every other reference (expressions, rule scopes, conditions, dependencies);
 * `cascade` also removes conditional `required`/`dependent*` entries and reports what now dangles.
 */
export interface RemoveFieldCommand {
  type: 'removeField';
  pointer: string;
  mode?: 'refuse' | 'cascade';
}

/** Renames a property in place and rewrites every reference to it. */
export interface RenameFieldCommand {
  type: 'renameField';
  pointer: string;
  newKey: string;
}

/** Moves a property to position `index` among its siblings (schema property order). */
export interface MoveFieldCommand {
  type: 'moveField';
  pointer: string;
  index: number;
}

/** Sets (or, without `value`, removes) a keyword of the location's schema. `properties` is edited through field commands. */
export interface SetKeywordCommand {
  type: 'setKeyword';
  pointer: string;
  keyword: string;
  value?: JsonValue;
}

export interface SetRequiredCommand {
  type: 'setRequired';
  pointer: string;
  required: boolean;
}

/** Sets (or, without `expr`, removes) the `x-computed` expression of a location. */
export interface SetComputedCommand {
  type: 'setComputed';
  pointer: string;
  expr?: Expr;
}

export interface AddUiElementCommand {
  type: 'addUiElement';
  container: string;
  index?: number;
  element: UiElementTemplate;
}

export interface RemoveUiElementCommand {
  type: 'removeUiElement';
  id: string;
}

/** Moves an element into `container` at final position `index`. */
export interface MoveUiElementCommand {
  type: 'moveUiElement';
  id: string;
  container: string;
  index: number;
}

/** Sets (or, without `value`, removes) a member of a UI element: `['label']`, `['options', 'widget']`, … */
export interface SetUiPropertyCommand {
  type: 'setUiProperty';
  id: string;
  path: string[];
  value?: JsonValue;
}

/** Replaces the rules of an element (one rule is written as JSON Forms `rule`, several as `rules`). */
export interface SetRuleCommand {
  type: 'setRule';
  id: string;
  rules: UiRule[];
}

/** Wraps sibling elements in a new `Group` placed where the first of them was. */
export interface WrapInGroupCommand {
  type: 'wrapInGroup';
  ids: string[];
  label?: string;
  /** Id for the new group (default: generated `el-<n>`). */
  id?: string;
}

/** Adds a `Category` (a step/tab) to an existing `Categorization`, or creates the categorization first. */
export interface AddCategoryCommand {
  type: 'addCategory';
  categorization:
    | string
    | {
        create: { container: string; index?: number; label?: string; id?: string; variant?: 'tabs' | 'stepper' | 'accordion' | 'sections' };
      };
  label: string;
  index?: number;
  id?: string;
}

/** Shallow-merges manifest metadata; a member without value is removed. */
export interface SetManifestCommand {
  type: 'setManifest';
  patch: ManifestPatch;
}

/** Low-level document patch (inverses are patches). Paths start at the document: `['schema', 'title']`. */
export interface PatchCommand {
  type: 'patch';
  ops: PatchOp[];
}

export type Command =
  | AddFieldCommand
  | RemoveFieldCommand
  | RenameFieldCommand
  | MoveFieldCommand
  | SetKeywordCommand
  | SetRequiredCommand
  | SetComputedCommand
  | AddUiElementCommand
  | RemoveUiElementCommand
  | MoveUiElementCommand
  | SetUiPropertyCommand
  | SetRuleCommand
  | WrapInGroupCommand
  | AddCategoryCommand
  | SetManifestCommand
  | PatchCommand;

export type CommandType = Command['type'];

export interface ApplyOptions {
  /** Plugin operations expressions may use (`x:<name>`). */
  pluginOps?: readonly string[];
  /** Async checks `x-checks` entries may use. */
  pluginChecks?: readonly string[];
  limits?: Partial<FormspecLimits>;
}

export interface ApplyResult {
  /** The new document, or the input document unchanged when the command failed or changed nothing. */
  readonly doc: BuilderDocument;
  /** Restores the input document exactly (key order included) when applied to `doc`. */
  readonly inverse: Command;
  /** Command diagnostics. Any `error` means the command was rejected and `doc` is the input document. */
  readonly diagnostics: readonly Diagnostic[];
  readonly changed: boolean;
}

// ── Apply ─────────────────────────────────────────────────────────────────────────────────────

type Outcome = { doc?: BuilderDocument; diagnostics: Diagnostic[] };

const NO_OP: PatchCommand = Object.freeze({ type: 'patch', ops: [] }) as PatchCommand;

/**
 * Applies one command. Pure: the input document is never modified. Author errors (unknown field, duplicate key,
 * references that would break, …) are returned as diagnostics, never thrown.
 */
export function applyCommand(doc: BuilderDocument, cmd: Command, options: ApplyOptions = {}): ApplyResult {
  let out: Outcome;
  try {
    out = run(doc, cmd, options);
  } catch (e) {
    if (!(e instanceof FormspecError)) throw e;
    out = { diagnostics: [e.toDiagnostic()] };
  }
  if (hasErrors(out.diagnostics) || !out.doc || out.doc === doc || sameJson(out.doc, doc)) {
    return { doc, inverse: NO_OP, diagnostics: out.diagnostics, changed: false };
  }
  return { doc: out.doc, inverse: { type: 'patch', ops: diffJson(out.doc, doc) }, diagnostics: out.diagnostics, changed: true };
}

/** Applies commands in order as one unit: on the first error nothing is applied. The inverse restores the input. */
export function applyCommands(doc: BuilderDocument, cmds: readonly Command[], options: ApplyOptions = {}): ApplyResult {
  let cur = doc;
  const diagnostics: Diagnostic[] = [];
  for (const cmd of cmds) {
    const res = applyCommand(cur, cmd, options);
    diagnostics.push(...res.diagnostics);
    if (hasErrors(res.diagnostics)) return { doc, inverse: NO_OP, diagnostics, changed: false };
    cur = res.doc;
  }
  if (cur === doc) return { doc, inverse: NO_OP, diagnostics, changed: false };
  return { doc: cur, inverse: { type: 'patch', ops: diffJson(cur, doc) }, diagnostics, changed: true };
}

/** Short human label for history menus ("Add field email"). */
export function describeCommand(cmd: Command): string {
  switch (cmd.type) {
    case 'addField':
      return `Add field ${cmd.key}`;
    case 'removeField':
      return `Remove field ${cmd.pointer}`;
    case 'renameField':
      return `Rename ${cmd.pointer} to ${cmd.newKey}`;
    case 'moveField':
      return `Move field ${cmd.pointer}`;
    case 'setKeyword':
      return `Set ${cmd.keyword} of ${cmd.pointer || 'form'}`;
    case 'setRequired':
      return `${cmd.required ? 'Require' : 'Unrequire'} ${cmd.pointer}`;
    case 'setComputed':
      return `${cmd.expr === undefined ? 'Clear' : 'Set'} computed value of ${cmd.pointer}`;
    case 'addUiElement':
      return `Add ${cmd.element.type}`;
    case 'removeUiElement':
      return `Remove element ${cmd.id}`;
    case 'moveUiElement':
      return `Move element ${cmd.id}`;
    case 'setUiProperty':
      return `Set ${cmd.path.join('.')} of ${cmd.id}`;
    case 'setRule':
      return `Set rules of ${cmd.id}`;
    case 'wrapInGroup':
      return `Group ${cmd.ids.length} element${cmd.ids.length === 1 ? '' : 's'}`;
    case 'addCategory':
      return `Add category ${cmd.label}`;
    case 'setManifest':
      return 'Edit form details';
    case 'patch':
      return 'Edit document';
  }
}

function run(doc: BuilderDocument, cmd: Command, options: ApplyOptions): Outcome {
  if (!isPlainObject(cmd) || typeof cmd.type !== 'string') return fail('INVALID_SCHEMA', 'A command must be an object with a "type"');
  switch (cmd.type) {
    case 'addField':
      return addField(doc, cmd);
    case 'removeField':
      return removeField(doc, cmd, options);
    case 'renameField':
      return renameField(doc, cmd);
    case 'moveField':
      return moveField(doc, cmd);
    case 'setKeyword':
      return setKeyword(doc, cmd, options);
    case 'setRequired':
      return setRequired(doc, cmd);
    case 'setComputed':
      return setKeyword(doc, { type: 'setKeyword', pointer: cmd.pointer, keyword: 'x-computed', value: cmd.expr as JsonValue }, options);
    case 'addUiElement':
      return addUiElement(doc, cmd);
    case 'removeUiElement':
      return removeUiElement(doc, cmd);
    case 'moveUiElement':
      return moveUiElement(doc, cmd);
    case 'setUiProperty':
      return setUiProperty(doc, cmd, options);
    case 'setRule':
      return setRule(doc, cmd, options);
    case 'wrapInGroup':
      return wrapInGroup(doc, cmd);
    case 'addCategory':
      return addCategory(doc, cmd);
    case 'setManifest':
      return setManifest(doc, cmd);
    case 'patch':
      return patch(doc, cmd);
    default:
      return fail('INVALID_SCHEMA', `Unknown command type "${(cmd as { type: string }).type}"`);
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────

function fail(code: Diagnostic['code'], message: string, at?: string): Outcome {
  return { diagnostics: [diag(code, message, at)] };
}

function makeDoc(schema: unknown, uiSchema: unknown, manifest: unknown): BuilderDocument {
  const doc: Record<string, unknown> = { schema, uiSchema };
  if (manifest !== undefined) doc['manifest'] = manifest;
  return Object.freeze(doc) as unknown as BuilderDocument;
}

function withSchema(doc: BuilderDocument, schema: unknown): BuilderDocument {
  return makeDoc(schema, doc.uiSchema, doc.manifest);
}

function withUi(doc: BuilderDocument, ui: unknown): BuilderDocument {
  return makeDoc(doc.schema, ui, doc.manifest);
}

function tokensOf(pointer: unknown): { tokens?: string[]; error?: Outcome } {
  if (typeof pointer !== 'string') return { error: fail('INVALID_POINTER', 'A data pointer must be a string') };
  try {
    return { tokens: parsePointer(pointer) };
  } catch (e) {
    return { error: fail('INVALID_POINTER', (e as Error).message, pointer) };
  }
}

/** Locates a property definition (not the root, not an array item template). */
function locateProperty(doc: BuilderDocument, pointer: unknown): { loc?: FieldLocation & { holder: Path; key: string }; error?: Outcome } {
  const t = tokensOf(pointer);
  if (t.error) return t;
  if (t.tokens!.length === 0) return { error: fail('INVALID_POINTER', 'The form root is not a property') };
  const res = locateField(doc.schema, t.tokens!);
  if (res.error !== undefined) return { error: fail('UNKNOWN_PATH', res.error, pointer as string) };
  if (!res.loc.holder || res.loc.key === undefined) {
    return { error: fail('INVALID_POINTER', `${pointer as string} is an array item or tuple location, not a property`, pointer as string) };
  }
  return { loc: res.loc as FieldLocation & { holder: Path; key: string } };
}

function validKey(key: unknown, what = 'Property name'): string | undefined {
  if (typeof key !== 'string' || key === '') return `${what} must be a non-empty string`;
  if (isForbiddenSegment(key)) return `${what} "${key}" is not allowed`;
  if (key === WILDCARD) return `${what} "*" cannot be addressed by pointers and selectors`;
  return undefined;
}

function exprDiagnostics(expr: unknown, at: string, options: ApplyOptions): Diagnostic[] {
  const res = compileExpr(expr, at, { limits: resolveLimits(options.limits), pluginOps: new Set(options.pluginOps ?? []) });
  return res.diagnostics.filter((d) => d.severity === 'error');
}

function findEntry(doc: BuilderDocument, id: unknown): { entry?: UiEntry; error?: Outcome } {
  if (typeof id !== 'string') return { error: fail('INVALID_UI_SCHEMA', 'A UI element id must be a string') };
  const entry = findUiElement(doc.uiSchema, id);
  return entry ? { entry } : { error: fail('INVALID_UI_SCHEMA', `No UI element with id "${id}"`, id) };
}

function findContainer(doc: BuilderDocument, id: unknown): { entry?: UiEntry; error?: Outcome } {
  const res = findEntry(doc, id);
  if (res.entry && !CONTAINER_TYPES.has(res.entry.type ?? '')) {
    return { error: fail('INVALID_UI_SCHEMA', `UI element "${String(id)}" (${res.entry.type}) cannot hold elements`, String(id)) };
  }
  return res;
}

/** Categorization holds only Category/Categorization; a Category lives only in a Categorization. */
function placementError(containerType: string | undefined, childType: unknown): string | undefined {
  if (containerType === 'Categorization' && childType !== 'Category' && childType !== 'Categorization') {
    return 'A Categorization can only contain Category or Categorization elements';
  }
  if (childType === 'Category' && containerType !== 'Categorization') return 'A Category can only be placed inside a Categorization';
  return undefined;
}

function elementsLength(entry: UiEntry): number {
  const els = entry.element['elements'];
  return Array.isArray(els) ? els.length : 0;
}

function toElement(value: unknown, where: string): { element?: Record<string, unknown>; error?: Outcome } {
  const res = toStrictJson(value, where);
  if (res.error !== undefined) return { error: fail('INVALID_UI_SCHEMA', res.error) };
  if (!isPlainObject(res.value) || typeof res.value['type'] !== 'string') {
    return { error: fail('INVALID_UI_SCHEMA', 'A UI element must be an object with a "type"') };
  }
  return { element: res.value };
}

function insertElement(doc: BuilderDocument, container: UiEntry, index: number | undefined, element: unknown): Outcome {
  const placed = placementError(container.type, (element as Record<string, unknown>)['type']);
  if (placed) return fail('INVALID_UI_SCHEMA', placed, container.id);
  const ids = assignIds(element, collectIds(doc.uiSchema), true);
  if (ids.error) return fail('INVALID_UI_SCHEMA', ids.error);
  const at = index === undefined ? elementsLength(container) : clamp(index, 0, elementsLength(container));
  return { doc: withUi(doc, insertIn(doc.uiSchema, [...container.path, 'elements'], at, ids.element)), diagnostics: [] };
}

function sameTokens(a: readonly string[] | null, b: readonly string[] | null): boolean {
  return a !== null && b !== null && a.length === b.length && a.every((t, i) => t === b[i]);
}

function removeFromList(
  schema: unknown,
  arrayPath: Path,
  drop: (value: unknown, index: number) => boolean,
  dropEmptyKey: boolean,
): unknown {
  const list = getIn(schema, arrayPath);
  if (!Array.isArray(list)) return schema;
  const next = list.filter((v, i) => !drop(v, i));
  if (next.length === list.length) return schema;
  return setIn(schema, arrayPath, next.length === 0 && dropEmptyKey ? undefined : Object.freeze(next));
}

/** Path order where later array positions sort later (removal goes from last to first). */
function comparePaths(a: Path, b: Path): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) continue;
    if (isIndexToken(a[i]) && isIndexToken(b[i])) return Number(a[i]) - Number(b[i]);
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

function removeUiPaths(ui: unknown, paths: Path[]): unknown {
  const sorted = [...paths].sort(comparePaths);
  const outer = sorted.filter((p, i) => !sorted.some((q, j) => j !== i && q.length < p.length && isWithin(p, q)));
  let out = ui;
  for (const p of outer.reverse()) out = setIn(out, p, undefined);
  return out;
}

// ── Field commands ────────────────────────────────────────────────────────────────────────────

function addField(doc: BuilderDocument, cmd: AddFieldCommand): Outcome {
  const keyError = validKey(cmd.key);
  if (keyError) return fail('INVALID_SCHEMA', keyError);
  const t = tokensOf(cmd.parent);
  if (t.error) return t.error;
  const parentTokens = t.tokens!;
  let parentPath: Path = [];
  if (parentTokens.length) {
    const res = locateField(doc.schema, parentTokens);
    if (res.error !== undefined) return fail('UNKNOWN_PATH', res.error, cmd.parent);
    parentPath = res.loc.path;
  }
  const parent = getIn(doc.schema, parentPath);
  if (!isPlainObject(parent)) return fail('INVALID_SCHEMA', `${cmd.parent || '(root)'} is not an object schema`, cmd.parent);
  const type = parent['type'];
  if (type !== undefined && type !== 'object' && !(Array.isArray(type) && type.includes('object'))) {
    return fail('INVALID_SCHEMA', `${cmd.parent || '(root)'} is not an object (type ${JSON.stringify(type)})`, cmd.parent);
  }
  const fieldTokens = [...parentTokens, cmd.key];
  const pointer = formatPointer(fieldTokens);
  if (locateField(doc.schema, fieldTokens).loc) return fail('INVALID_SCHEMA', `${pointer} already exists`, pointer);
  const value = toStrictJson(cmd.schema, pointer);
  if (value.error !== undefined) return fail('INVALID_SCHEMA', value.error, pointer);
  if (typeof value.value !== 'boolean' && !isPlainObject(value.value))
    return fail('INVALID_SCHEMA', 'A field schema must be an object or a boolean');

  let schema: unknown = doc.schema;
  const propsPath = [...parentPath, 'properties'];
  if (!isPlainObject(getIn(schema, propsPath))) schema = setIn(schema, propsPath, Object.freeze({}));
  const count = Object.keys(getIn(schema, propsPath) as object).length;
  schema = placeKeyIn(schema, propsPath, cmd.key, value.value, cmd.index === undefined ? count : cmd.index);
  if (cmd.required) {
    const req = getIn(schema, [...parentPath, 'required']);
    const list = Array.isArray(req) ? req : [];
    if (!list.includes(cmd.key)) schema = setIn(schema, [...parentPath, 'required'], Object.freeze([...list, cmd.key]));
  }
  let next = withSchema(doc, schema);
  if (cmd.ui) {
    const c = findContainer(next, cmd.ui.container);
    if (c.error) return c.error;
    const container = c.entry!;
    const el = toElement(cmd.ui.element ?? { type: 'Control' }, 'ui.element');
    if (el.error) return el.error;
    let element = el.element!;
    if (element['type'] === 'Control') {
      const context = container.context;
      if (context === null)
        return fail('INVALID_UI_SCHEMA', `The data context of "${cmd.ui.container}" cannot be resolved`, cmd.ui.container);
      const relative = fieldTokens.slice(context.length);
      if (!coversTokens(context, fieldTokens) || relative.includes(WILDCARD)) {
        return fail(
          'INVALID_UI_SCHEMA',
          `A control for ${pointer} cannot be placed in "${cmd.ui.container}": array-item fields go inside the array's detail layout`,
          cmd.ui.container,
        );
      }
      const scope = scopeFor(relative);
      element = (hasOwnKey(element, 'scope') ? setIn(element, ['scope'], scope) : withScopeAfterType(element, scope)) as Record<
        string,
        unknown
      >;
    }
    const inserted = insertElement(next, container, cmd.ui.index, element);
    if (!inserted.doc) return inserted;
    next = inserted.doc;
  }
  return { doc: next, diagnostics: [] };
}

function withScopeAfterType(element: Record<string, unknown>, scope: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(element)) {
    out[k] = element[k];
    if (k === 'type') out['scope'] = scope;
  }
  return Object.freeze(out);
}

/** Reference kinds removed together with a field in every mode. */
const STRUCTURAL = new Set(['required', 'control-scope', 'schema-property']);

function removeField(doc: BuilderDocument, cmd: RemoveFieldCommand, options: ApplyOptions): Outcome {
  const l = locateProperty(doc, cmd.pointer);
  if (l.error) return l.error;
  const loc = l.loc!;
  const tokens = loc.tokens;
  const mode = cmd.mode ?? 'refuse';
  if (mode !== 'refuse' && mode !== 'cascade') return fail('INVALID_SCHEMA', 'removeField mode must be "refuse" or "cascade"');
  const plan = compileForm({
    schema: doc.schema,
    uiSchema: doc.uiSchema,
    pluginOps: options.pluginOps,
    pluginChecks: options.pluginChecks,
    limits: options.limits,
  });
  const matched = matchReferences(collectReferences(doc, plan), tokens, { holder: loc.holder, key: loc.key });
  const external = matched.filter((r) => !isInternal(r, tokens));
  const dependents = external.filter((r) => !STRUCTURAL.has(r.kind));
  if (mode === 'refuse' && dependents.length) {
    const refs = dedupeRefs(dependents.map((r) => toReference(r, tokens)));
    return {
      diagnostics: [
        diag(
          'UNKNOWN_PATH',
          `Cannot remove ${cmd.pointer}: ${refs.length} reference${refs.length === 1 ? '' : 's'} would break (${refs
            .map((r) => `${r.kind} at ${r.at}`)
            .join('; ')}). Remove them first or use mode "cascade".`,
          cmd.pointer,
        ),
        ...refs.map((r) => diag('UNKNOWN_PATH', `${r.kind} ${JSON.stringify(r.text)} refers to ${r.target}`, r.at, 'info')),
      ],
    };
  }
  const exact = (r: RawRef) => r.target.length === tokens.length;
  const listKinds = mode === 'cascade' ? new Set(['required', 'conditional-required', 'dependent']) : new Set(['required']);
  const keyKinds = mode === 'cascade' ? new Set(['schema-property', 'dependent']) : new Set(['schema-property']);
  let schema: unknown = doc.schema;
  // 1. List entries (required, dependentRequired values), grouped per array.
  const lists = new Map<string, { path: Path; indices: Set<number>; dropEmpty: boolean }>();
  for (const r of external) {
    if (r.key !== undefined || !exact(r) || !listKinds.has(r.kind) || r.area !== 'schema' || r.rewrite) continue;
    const arrayPath = r.path.slice(0, -1);
    const id = arrayPath.join('\u0000');
    const entry = lists.get(id) ?? { path: arrayPath, indices: new Set<number>(), dropEmpty: r.kind !== 'dependent' };
    entry.indices.add(Number(r.path[r.path.length - 1]));
    lists.set(id, entry);
  }
  for (const { path, indices, dropEmpty } of lists.values()) schema = removeFromList(schema, path, (_v, i) => indices.has(i), dropEmpty);
  // 2. Definitions and dependent keys, deepest first.
  const keyed = external.filter((r) => r.key !== undefined && keyKinds.has(r.kind));
  const deletions: { holder: Path; key: string }[] = [
    { holder: [...loc.holder, 'properties'], key: loc.key },
    ...keyed.map((r) => ({ holder: r.path, key: r.key! })),
  ];
  deletions.sort((a, b) => b.holder.length - a.holder.length);
  for (const d of deletions) {
    if (getIn(schema, [...d.holder, d.key]) === undefined) continue;
    schema = setIn(schema, [...d.holder, d.key], undefined);
    const holder = getIn(schema, d.holder);
    const last = d.holder[d.holder.length - 1];
    if ((last === 'dependentRequired' || last === 'dependentSchemas') && isPlainObject(holder) && Object.keys(holder).length === 0) {
      schema = setIn(schema, d.holder, undefined);
    }
  }
  // 3. UI controls bound to the field or below it.
  const diagnostics: Diagnostic[] = [];
  const controls = uiEntries(doc.uiSchema).filter((e) => e.type === 'Control' && e.target && coversTokens(tokens, e.target));
  const removable = controls.filter((e) => e.parent);
  if (removable.length < controls.length) {
    diagnostics.push(diag('UNKNOWN_PATH', 'The root UI element is bound to the removed field; replace it', '', 'warning'));
  }
  const ui = removeUiPaths(
    doc.uiSchema,
    removable.map((e) => e.path),
  );
  // 4. What now dangles (cascade only: refuse mode never gets here with dependents).
  const handled = new Set([...listKinds, ...keyKinds]);
  const seen = new Set<string>();
  for (const r of dependents) {
    if (handled.has(r.kind) && (r.key !== undefined || (exact(r) && !r.rewrite))) continue;
    const ref = toReference(r, tokens);
    const key = `${ref.kind}|${ref.at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.kind === 'selector-match') {
      diagnostics.push(diag('UNKNOWN_PATH', `Selector ${ref.text} no longer matches ${ref.target}`, ref.at, 'info'));
    } else {
      diagnostics.push(diag('UNKNOWN_PATH', `${ref.kind} ${JSON.stringify(ref.text)} refers to removed ${ref.target}`, ref.at, 'warning'));
    }
  }
  return { doc: makeDoc(schema, ui, doc.manifest), diagnostics };
}

function dedupeRefs<T extends { kind: string; at: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((r) => {
    const key = `${r.kind}|${r.at}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renameField(doc: BuilderDocument, cmd: RenameFieldCommand): Outcome {
  const l = locateProperty(doc, cmd.pointer);
  if (l.error) return l.error;
  const loc = l.loc!;
  const keyError = validKey(cmd.newKey);
  if (keyError) return fail('INVALID_SCHEMA', keyError, cmd.pointer);
  if (cmd.newKey === loc.key) return { doc, diagnostics: [] };
  const target = [...loc.tokens.slice(0, -1), cmd.newKey];
  if (locateField(doc.schema, target).loc) return fail('INVALID_SCHEMA', `${formatPointer(target)} already exists`, formatPointer(target));
  const { schema, uiSchema } = renameReferences(doc, loc.tokens, cmd.newKey);
  return { doc: makeDoc(schema, uiSchema, doc.manifest), diagnostics: [] };
}

function moveField(doc: BuilderDocument, cmd: MoveFieldCommand): Outcome {
  const l = locateProperty(doc, cmd.pointer);
  if (l.error) return l.error;
  const loc = l.loc!;
  if (typeof cmd.index !== 'number' || !Number.isFinite(cmd.index)) return fail('INVALID_SCHEMA', 'moveField needs a numeric index');
  const props = [...loc.holder, 'properties'];
  return { doc: withSchema(doc, placeKeyIn(doc.schema, props, loc.key, getIn(doc.schema, loc.path), cmd.index)), diagnostics: [] };
}

function setKeyword(doc: BuilderDocument, cmd: SetKeywordCommand, options: ApplyOptions): Outcome {
  const t = tokensOf(cmd.pointer);
  if (t.error) return t.error;
  if (typeof cmd.keyword !== 'string' || cmd.keyword === '' || isForbiddenSegment(cmd.keyword)) {
    return fail('INVALID_SCHEMA', `Invalid keyword ${JSON.stringify(cmd.keyword)}`, cmd.pointer);
  }
  if (cmd.keyword === 'properties')
    return fail('INVALID_SCHEMA', 'Edit "properties" with addField, removeField and renameField', cmd.pointer);
  const res = locateField(doc.schema, t.tokens!);
  if (res.error !== undefined) return fail('UNKNOWN_PATH', res.error, cmd.pointer);
  const node = getIn(doc.schema, res.loc.path);
  if (!isPlainObject(node))
    return fail('INVALID_SCHEMA', `${cmd.pointer || '(root)'} is a boolean schema; replace it with setKeyword on its parent`);
  const at = `#${formatPointer([...res.loc.path, cmd.keyword])}`;
  if (cmd.value === undefined) {
    if (!hasOwnKey(node, cmd.keyword)) return { doc, diagnostics: [] };
    return { doc: withSchema(doc, setIn(doc.schema, [...res.loc.path, cmd.keyword], undefined)), diagnostics: [] };
  }
  const value = toStrictJson(cmd.value, at);
  if (value.error !== undefined) return fail('INVALID_SCHEMA', value.error, at);
  if (cmd.keyword === 'x-computed') {
    const errors = exprDiagnostics(value.value, at, options);
    if (errors.length) return { diagnostics: errors };
  }
  if (cmd.keyword === 'x-rules' && !Array.isArray(value.value)) return fail('INVALID_SCHEMA', '"x-rules" must be an array', at);
  return { doc: withSchema(doc, setIn(doc.schema, [...res.loc.path, cmd.keyword], value.value)), diagnostics: [] };
}

function setRequired(doc: BuilderDocument, cmd: SetRequiredCommand): Outcome {
  const l = locateProperty(doc, cmd.pointer);
  if (l.error) return l.error;
  const loc = l.loc!;
  const holderList = [...loc.holder, 'required'];
  const unconditional = matchReferences(collectReferences(doc), loc.tokens).filter(
    (r) => r.kind === 'required' && r.target.length === loc.tokens.length,
  );
  let schema: unknown = doc.schema;
  if (cmd.required) {
    const current = getIn(schema, holderList);
    if (unconditional.length || (Array.isArray(current) && current.includes(loc.key))) return { doc, diagnostics: [] };
    schema = setIn(schema, holderList, Object.freeze([...(Array.isArray(current) ? current : []), loc.key]));
  } else {
    const paths = new Map<string, Path>([[holderList.join('\u0000'), holderList]]);
    for (const r of unconditional) paths.set(r.path.slice(0, -1).join('\u0000'), r.path.slice(0, -1));
    for (const p of paths.values()) schema = removeFromList(schema, p, (v) => v === loc.key, true);
  }
  return { doc: withSchema(doc, schema), diagnostics: [] };
}

// ── UI commands ───────────────────────────────────────────────────────────────────────────────

function addUiElement(doc: BuilderDocument, cmd: AddUiElementCommand): Outcome {
  const c = findContainer(doc, cmd.container);
  if (c.error) return c.error;
  const el = toElement(cmd.element, 'element');
  if (el.error) return el.error;
  return insertElement(doc, c.entry!, cmd.index, el.element);
}

function removeUiElement(doc: BuilderDocument, cmd: RemoveUiElementCommand): Outcome {
  const f = findEntry(doc, cmd.id);
  if (f.error) return f.error;
  if (!f.entry!.parent) return fail('INVALID_UI_SCHEMA', 'The root UI element cannot be removed', cmd.id);
  return { doc: withUi(doc, setIn(doc.uiSchema, f.entry!.path, undefined)), diagnostics: [] };
}

function hasBindings(entry: UiEntry): boolean {
  let found = false;
  const visit = (e: unknown, isElement: boolean): void => {
    if (found || !isPlainObject(e)) return;
    if (isElement && (e['type'] === 'Control' || e['rule'] !== undefined || e['rules'] !== undefined)) {
      found = true;
      return;
    }
    const els = e['elements'];
    if (Array.isArray(els)) for (const c of els) visit(c, true);
  };
  visit(entry.element, true);
  return found;
}

function moveUiElement(doc: BuilderDocument, cmd: MoveUiElementCommand): Outcome {
  const f = findEntry(doc, cmd.id);
  if (f.error) return f.error;
  const el = f.entry!;
  if (!el.parent || el.index === undefined) return fail('INVALID_UI_SCHEMA', 'Only elements inside a layout can be moved', cmd.id);
  const c = findContainer(doc, cmd.container);
  if (c.error) return c.error;
  const container = c.entry!;
  if (isWithin(container.path, el.path)) return fail('INVALID_UI_SCHEMA', 'An element cannot be moved into itself', cmd.id);
  const placed = placementError(container.type, el.type);
  if (placed) return fail('INVALID_UI_SCHEMA', placed, cmd.container);
  if (!sameTokens(el.context, container.context) && hasBindings(el)) {
    return fail(
      'INVALID_UI_SCHEMA',
      `"${cmd.id}" is bound to data relative to its context and cannot move into a different data context (array detail)`,
      cmd.id,
    );
  }
  if (typeof cmd.index !== 'number' || !Number.isFinite(cmd.index)) return fail('INVALID_SCHEMA', 'moveUiElement needs a numeric index');
  const removed = setIn(doc.uiSchema, el.path, undefined);
  const target = findUiElement(removed, container.id!)!;
  const ui = insertIn(removed, [...target.path, 'elements'], clamp(cmd.index, 0, elementsLength(target)), el.element);
  return { doc: withUi(doc, ui), diagnostics: [] };
}

const LAYOUT_SWITCH = new Set(['VerticalLayout', 'HorizontalLayout', 'Group']);

function setUiProperty(doc: BuilderDocument, cmd: SetUiPropertyCommand, options: ApplyOptions): Outcome {
  const f = findEntry(doc, cmd.id);
  if (f.error) return f.error;
  const entry = f.entry!;
  const path = cmd.path;
  if (!Array.isArray(path) || path.length === 0 || path.some((p) => typeof p !== 'string' || isForbiddenSegment(p))) {
    return fail('INVALID_UI_SCHEMA', 'setUiProperty needs a non-empty path of member names', cmd.id);
  }
  const head = path[0];
  if (head === 'elements') return fail('INVALID_UI_SCHEMA', 'Edit "elements" with addUiElement, moveUiElement and removeUiElement', cmd.id);
  let value: JsonValue | undefined;
  if (cmd.value !== undefined) {
    const res = toStrictJson(cmd.value, path.join('/'));
    if (res.error !== undefined) return fail('INVALID_UI_SCHEMA', res.error, cmd.id);
    value = res.value;
  }
  if (head === 'type') {
    if (path.length !== 1 || !LAYOUT_SWITCH.has(entry.type ?? '') || typeof value !== 'string' || !LAYOUT_SWITCH.has(value)) {
      return fail('INVALID_UI_SCHEMA', 'Only VerticalLayout, HorizontalLayout and Group can switch type (between themselves)', cmd.id);
    }
  }
  if (head === 'id') {
    if (path.length !== 1 || typeof value !== 'string' || value === '')
      return fail('INVALID_UI_SCHEMA', 'An id must be a non-empty string', cmd.id);
    if (value !== entry.id && collectIds(doc.uiSchema).has(value))
      return fail('INVALID_UI_SCHEMA', `UI element id "${value}" is already used`, cmd.id);
  }
  if (head === 'rule' || head === 'rules') {
    if (path.length !== 1) return fail('INVALID_UI_SCHEMA', 'Edit rules with setRule', cmd.id);
    const list = value === undefined ? [] : head === 'rule' ? [value] : value;
    const errors = rulesDiagnostics(list, cmd.id, options);
    if (errors.length) return { diagnostics: errors };
  }
  if (head === 'options' && path[1] === 'detail') {
    if (path.length !== 2) return fail('INVALID_UI_SCHEMA', 'Edit detail elements with the element commands (their ids)', cmd.id);
    if (entry.type !== 'Control') return fail('INVALID_UI_SCHEMA', 'Only array controls have a detail layout', cmd.id);
    if (value !== undefined) {
      if (!isPlainObject(value) || typeof value['type'] !== 'string')
        return fail('INVALID_UI_SCHEMA', 'A detail must be a UI element', cmd.id);
      const own = new Set<string>();
      const oldDetail = getIn(entry.element, ['options', 'detail']);
      if (oldDetail !== undefined) for (const id of collectIds(oldDetail)) own.add(id);
      const reserved = new Set([...collectIds(doc.uiSchema)].filter((id) => !own.has(id)));
      const ids = assignIds(value, reserved, true);
      if (ids.error) return fail('INVALID_UI_SCHEMA', ids.error, cmd.id);
      value = ids.element as JsonValue;
    }
  }
  const full = [...entry.path, ...path];
  if (value === undefined && getIn(doc.uiSchema, full) === undefined) return { doc, diagnostics: [] };
  let ui = setIn(doc.uiSchema, full, value);
  if (value === undefined) {
    // Drop objects emptied by the removal (e.g. `options` after its last member), never the element itself.
    for (let n = full.length - 1; n > entry.path.length; n--) {
      const parent = getIn(ui, full.slice(0, n));
      if (isPlainObject(parent) && Object.keys(parent).length === 0) ui = setIn(ui, full.slice(0, n), undefined);
      else break;
    }
  }
  return { doc: withUi(doc, ui), diagnostics: [] };
}

const EFFECTS = new Set<RuleEffect>(['SHOW', 'HIDE', 'ENABLE', 'DISABLE', 'READONLY', 'WRITABLE']);

function rulesDiagnostics(rules: unknown, id: string, options: ApplyOptions): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (!Array.isArray(rules)) return [diag('INVALID_UI_SCHEMA', 'Rules must be an array', id)];
  const checkCondition = (c: unknown, at: string, depth: number): void => {
    if (!isPlainObject(c) || depth > 32) {
      out.push(diag('INVALID_UI_SCHEMA', 'A rule condition must be an object', at));
      return;
    }
    if (c['type'] === 'AND' || c['type'] === 'OR') {
      const list = c['conditions'];
      if (!Array.isArray(list) || list.length === 0)
        out.push(diag('INVALID_UI_SCHEMA', `${c['type']} needs a non-empty "conditions" array`, at));
      else list.forEach((sub, i) => checkCondition(sub, `${at}/conditions/${i}`, depth + 1));
    } else if ('expr' in c) {
      out.push(...exprDiagnostics(c['expr'], `${at}/expr`, options));
    } else if (typeof c['scope'] === 'string' && 'schema' in c) {
      if (!parseScope(c['scope'])) out.push(diag('INVALID_UI_SCHEMA', `Invalid scope ${JSON.stringify(c['scope'])}`, `${at}/scope`));
      const s = c['schema'];
      if (typeof s !== 'boolean' && !isPlainObject(s))
        out.push(diag('INVALID_UI_SCHEMA', 'A condition "schema" must be a schema', `${at}/schema`));
    } else {
      out.push(diag('INVALID_UI_SCHEMA', 'Unsupported rule condition (use { scope, schema }, { expr } or AND/OR)', at));
    }
  };
  rules.forEach((rule, i) => {
    const at = `${id}#/rules/${i}`;
    if (!isPlainObject(rule) || !EFFECTS.has(rule['effect'] as RuleEffect)) {
      out.push(diag('INVALID_UI_SCHEMA', `Rule effect must be one of ${[...EFFECTS].join(', ')}`, at));
      return;
    }
    checkCondition(rule['condition'], `${at}/condition`, 0);
  });
  return out;
}

function setRule(doc: BuilderDocument, cmd: SetRuleCommand, options: ApplyOptions): Outcome {
  const f = findEntry(doc, cmd.id);
  if (f.error) return f.error;
  const entry = f.entry!;
  const res = toStrictJson(cmd.rules, 'rules');
  if (res.error !== undefined) return fail('INVALID_UI_SCHEMA', res.error, cmd.id);
  const errors = rulesDiagnostics(res.value, cmd.id, options);
  if (errors.length) return { diagnostics: errors };
  const rules = res.value as JsonValue[];
  let ui: unknown = doc.uiSchema;
  if (rules.length === 1) {
    ui = setIn(ui, [...entry.path, 'rule'], rules[0]);
    ui = setIn(ui, [...entry.path, 'rules'], undefined);
  } else {
    ui = setIn(ui, [...entry.path, 'rule'], undefined);
    ui = setIn(ui, [...entry.path, 'rules'], rules.length ? rules : undefined);
  }
  return { doc: withUi(doc, ui), diagnostics: [] };
}

function wrapInGroup(doc: BuilderDocument, cmd: WrapInGroupCommand): Outcome {
  if (!Array.isArray(cmd.ids) || cmd.ids.length === 0) return fail('INVALID_UI_SCHEMA', 'wrapInGroup needs at least one element id');
  if (new Set(cmd.ids).size !== cmd.ids.length) return fail('INVALID_UI_SCHEMA', 'wrapInGroup ids must be unique');
  const entries: UiEntry[] = [];
  for (const id of cmd.ids) {
    const f = findEntry(doc, id);
    if (f.error) return f.error;
    entries.push(f.entry!);
  }
  const parent = entries[0].parent;
  const parentKey = parent?.path.join('/');
  if (!parent || entries.some((e) => e.parent?.path.join('/') !== parentKey || e.index === undefined)) {
    return fail('INVALID_UI_SCHEMA', 'Only sibling elements of one layout can be wrapped in a group');
  }
  const placed = placementError(parent.type, 'Group');
  if (placed) return fail('INVALID_UI_SCHEMA', placed, parent.id);
  if (cmd.label !== undefined && typeof cmd.label !== 'string') return fail('INVALID_UI_SCHEMA', 'A group label must be a string');
  const shell: Record<string, unknown> = { type: 'Group' };
  if (cmd.id !== undefined) shell['id'] = cmd.id;
  if (cmd.label !== undefined) shell['label'] = cmd.label;
  const ids = assignIds(deepFreeze(shell), collectIds(doc.uiSchema), true);
  if (ids.error) return fail('INVALID_UI_SCHEMA', ids.error);
  entries.sort((a, b) => a.index! - b.index!);
  const group = setIn(ids.element, ['elements'], Object.freeze(entries.map((e) => e.element)));
  let ui: unknown = doc.uiSchema;
  for (const e of [...entries].reverse()) ui = setIn(ui, e.path, undefined);
  ui = insertIn(ui, [...parent.path, 'elements'], entries[0].index!, group);
  return { doc: withUi(doc, ui), diagnostics: [] };
}

function addCategory(doc: BuilderDocument, cmd: AddCategoryCommand): Outcome {
  if (typeof cmd.label !== 'string') return fail('INVALID_UI_SCHEMA', 'A category needs a label');
  let current = doc;
  let categorizationId: string;
  if (typeof cmd.categorization === 'string') {
    categorizationId = cmd.categorization;
  } else if (isPlainObject(cmd.categorization) && isPlainObject(cmd.categorization.create)) {
    const spec = cmd.categorization.create;
    const c = findContainer(doc, spec.container);
    if (c.error) return c.error;
    const shell: Record<string, unknown> = { type: 'Categorization' };
    if (spec.id !== undefined) shell['id'] = spec.id;
    if (spec.label !== undefined) shell['label'] = spec.label;
    if (spec.variant !== undefined) shell['options'] = { variant: spec.variant };
    shell['elements'] = [];
    const created = toElement(shell, 'categorization');
    if (created.error) return created.error;
    const before = collectIds(doc.uiSchema);
    const inserted = insertElement(doc, c.entry!, spec.index, created.element);
    if (!inserted.doc) return inserted;
    current = inserted.doc;
    categorizationId = [...collectIds(current.uiSchema)].find((id) => !before.has(id))!;
  } else {
    return fail('INVALID_UI_SCHEMA', 'addCategory needs a categorization id or { create: { container } }');
  }
  const f = findEntry(current, categorizationId);
  if (f.error) return f.error;
  if (f.entry!.type !== 'Categorization')
    return fail('INVALID_UI_SCHEMA', `"${categorizationId}" is not a Categorization`, categorizationId);
  const category: Record<string, unknown> = { type: 'Category' };
  if (cmd.id !== undefined) category['id'] = cmd.id;
  category['label'] = cmd.label;
  category['elements'] = [];
  const el = toElement(category, 'category');
  if (el.error) return el.error;
  return insertElement(current, f.entry!, cmd.index, el.element);
}

// ── Document commands ─────────────────────────────────────────────────────────────────────────

const STATUSES = new Set(['draft', 'published', 'deprecated']);

function setManifest(doc: BuilderDocument, cmd: SetManifestCommand): Outcome {
  if (!isPlainObject(cmd.patch)) return fail('INVALID_MANIFEST', 'setManifest needs a patch object');
  const patch = cmd.patch as Record<string, unknown>;
  let manifest: unknown = doc.manifest ?? Object.freeze({});
  for (const key of Object.keys(patch)) {
    if (key === 'schema' || key === 'uiSchema') return fail('INVALID_MANIFEST', `"${key}" is part of the document, not of the manifest`);
    if (isForbiddenSegment(key)) return fail('INVALID_MANIFEST', `Manifest member "${key}" is not allowed`);
    const raw = patch[key];
    if (raw === undefined) {
      manifest = setIn(manifest, [key], undefined);
      continue;
    }
    const res = toStrictJson(raw, `manifest/${key}`);
    if (res.error !== undefined) return fail('INVALID_MANIFEST', res.error, `/${key}`);
    const v = res.value;
    if (key === 'formspec' && v !== '1') return fail('INVALID_MANIFEST', 'manifest.formspec must be "1"', '/formspec');
    if ((key === 'id' || key === 'version' || key === 'title' || key === 'description') && typeof v !== 'string') {
      return fail('INVALID_MANIFEST', `manifest.${key} must be a string`, `/${key}`);
    }
    if (key === 'status' && !STATUSES.has(v as string))
      return fail('INVALID_MANIFEST', 'manifest.status must be draft, published or deprecated', '/status');
    manifest = setIn(manifest, [key], v);
  }
  const empty = isPlainObject(manifest) && Object.keys(manifest).length === 0;
  return { doc: makeDoc(doc.schema, doc.uiSchema, empty ? undefined : manifest), diagnostics: [] };
}

function patch(doc: BuilderDocument, cmd: PatchCommand): Outcome {
  if (!Array.isArray(cmd.ops)) return fail('INVALID_SCHEMA', 'patch needs an "ops" array');
  const ops: PatchOp[] = [];
  for (const op of cmd.ops) {
    if (!isPlainObject(op) || !Array.isArray(op.path) || op.path.some((p) => typeof p !== 'string' || isForbiddenSegment(p))) {
      return fail('INVALID_POINTER', 'Each patch op needs a "path" array of member names');
    }
    if (op.value === undefined) {
      ops.push({ path: op.path });
      continue;
    }
    const res = toStrictJson(op.value, op.path.join('/'));
    if (res.error !== undefined) return fail('INVALID_SCHEMA', res.error);
    ops.push({ path: op.path, value: res.value });
  }
  if (ops.length === 0) return { doc, diagnostics: [] };
  const next = applyPatch(doc, ops);
  if (!isPlainObject(next)) return fail('INVALID_SCHEMA', 'A patch must leave a document object');
  for (const k of Object.keys(next))
    if (k !== 'schema' && k !== 'uiSchema' && k !== 'manifest') return fail('INVALID_SCHEMA', `Unknown document member "${k}"`);
  if (!isPlainObject(next['schema'])) return fail('INVALID_SCHEMA', 'The document schema must be an object');
  const ui = next['uiSchema'];
  if (!isPlainObject(ui) || typeof ui['type'] !== 'string') return fail('INVALID_UI_SCHEMA', 'The UI schema must be a UI element');
  if (next['manifest'] !== undefined && !isPlainObject(next['manifest'])) return fail('INVALID_MANIFEST', 'The manifest must be an object');
  return {
    doc: Object.isFrozen(next) ? (next as unknown as BuilderDocument) : (deepFreeze(next) as unknown as BuilderDocument),
    diagnostics: [],
  };
}
