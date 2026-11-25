import { isPlainObject } from '../json.js';
import { escapeToken, formatPointer, isRelativePointer, parsePointer } from '../pointer.js';
import { compileForm, selectorTargets } from '../plan/compile.js';
import type { FormPlan } from '../plan/types.js';
import { WILDCARD } from '../plan/types.js';
import type { BuilderDocument } from './document.js';
import { renameKeyIn, setIn, type Path } from './json-edit.js';
import { coversTokens, locateField } from './schema-tree.js';
import { uiEntries, type UiEntry } from './ui-tree.js';

/**
 * What kind of place refers to a data location:
 *
 * - `computed-ref` / `computed-selector`: `{ref}` / selector `path` inside an `x-computed` expression.
 * - `rule-ref` / `rule-selector` / `rule-path`: inside an `x-rules` entry (`assert`, `when`, `path`) or an
 *   `x-checks` entry (`args`, `when`, `path`).
 * - `ui-rule-ref` / `ui-rule-selector` / `ui-rule-scope`: inside a UI rule condition (`expr` or `scope`).
 * - `control-scope`: a UI Control bound to the location (including scopes inside an array's `options.detail`).
 * - `required`: an unconditional `required` entry of the parent object (`allOf` members included).
 * - `conditional-required`: a `required` entry under `then`/`else`/`anyOf`/`oneOf`/`dependentSchemas`.
 * - `dependent`: a `dependentRequired` key or entry, or a `dependentSchemas` key.
 * - `schema-property`: another definition of the same property (`allOf`/`anyOf`/`oneOf`/`then`/`else` members).
 * - `condition`: the property tested inside an `if`/`not`/`contains` condition (`properties` key or `required`).
 * - `selector-match`: a `{ where }` selector whose matches include the location (from the compiled plan).
 */
export type ReferenceKind =
  | 'computed-ref'
  | 'computed-selector'
  | 'rule-ref'
  | 'rule-selector'
  | 'rule-path'
  | 'ui-rule-ref'
  | 'ui-rule-selector'
  | 'ui-rule-scope'
  | 'control-scope'
  | 'required'
  | 'conditional-required'
  | 'dependent'
  | 'schema-property'
  | 'condition'
  | 'selector-match';

export type ReferenceLocation =
  | { readonly area: 'schema'; readonly path: readonly string[] }
  | { readonly area: 'ui'; readonly id?: string; readonly path: readonly string[]; readonly uiPath: readonly string[] };

export interface Reference {
  readonly kind: ReferenceKind;
  /** `#/properties/total/x-computed/add/0/ref` (data schema) or `el-4#/rules/0/condition/scope` (UI element id + path). */
  readonly at: string;
  /** The referring text as written (pointer, scope, key or `where` clause). */
  readonly text: string;
  /** Data template pointer the reference resolves to (`/items/*\/qty`). */
  readonly target: string;
  /** The reference lives inside the location itself (it disappears or moves with it). */
  readonly internal: boolean;
  readonly location: ReferenceLocation;
}

/** Internal reference record: everything needed to report, rename or remove it. */
export interface RawRef {
  readonly kind: ReferenceKind;
  readonly area: 'schema' | 'ui';
  /** String mode: path of the string value. Key mode: path of the object holding `key`. */
  readonly path: Path;
  readonly key?: string;
  readonly text: string;
  readonly target: readonly string[];
  readonly host: readonly string[] | null;
  readonly element?: UiEntry;
  /** New text after renaming token `k` of the target to `newKey`; `undefined` = unchanged. Absent in key mode. */
  readonly rewrite?: (k: number, newKey: string) => string | undefined;
  /** Key-mode references (definitions, dependent keys) and plain-key entries only match their exact location. */
  readonly exact: boolean;
}

const AGGREGATES = new Set(['count', 'sum', 'min', 'max', 'average', 'all', 'any']);

interface PointerRef {
  up: number;
  rest: string[];
}

function parseRefText(text: string): PointerRef | null {
  try {
    if (isRelativePointer(text)) {
      const m = /^(0|[1-9][0-9]*)(\/.*)?$/.exec(text);
      if (!m) return null;
      return { up: Number(m[1]), rest: parsePointer(m[2] ?? '') };
    }
    return { up: -1, rest: parsePointer(text) };
  } catch {
    return null;
  }
}

function resolveRef(p: PointerRef, base: readonly string[] | null): string[] | null {
  if (p.up < 0) return p.rest;
  if (base === null || p.up > base.length) return null;
  return [...base.slice(0, base.length - p.up), ...p.rest];
}

function pointerRewriter(p: PointerRef, base: readonly string[] | null): (k: number, newKey: string) => string | undefined {
  const kept = p.up < 0 ? 0 : base!.length - p.up;
  return (k, newKey) => {
    if (k < kept) return undefined;
    const rest = p.rest.slice();
    rest[k - kept] = newKey;
    return p.up < 0 ? formatPointer(rest) : `${p.up}${formatPointer(rest)}`;
  };
}

interface ParsedScope {
  tokens: string[];
  rewrite: (index: number, newKey: string) => string | undefined;
}

/** Parses a UI scope (JSON Forms schema form or data pointer) keeping enough to rewrite one property key. */
export function parseScope(scope: string): ParsedScope | null {
  if (!scope.startsWith('#')) {
    const p = parseRefText(scope);
    if (!p || p.up >= 0) return null;
    return { tokens: p.rest, rewrite: (i, newKey) => formatPointer(p.rest.map((t, j) => (j === i ? newKey : t))) };
  }
  if (scope === '#') return { tokens: [], rewrite: () => undefined };
  let decoded: string;
  try {
    decoded = decodeURIComponent(scope.slice(1));
  } catch {
    return null;
  }
  if (!decoded.startsWith('/')) return null;
  const segs = decoded.slice(1).split('/');
  const unescape = (s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~');
  const tokens: string[] = [];
  const keySeg: number[] = [];
  for (let i = 0; i < segs.length; i++) {
    const t = unescape(segs[i]);
    if (t === 'properties' || t === 'prefixItems') {
      if (i + 1 >= segs.length) return null;
      tokens.push(unescape(segs[i + 1]));
      keySeg.push(t === 'properties' ? i + 1 : -1);
      i++;
    } else if (t === 'items' || t === 'additionalProperties') {
      tokens.push(WILDCARD);
      keySeg.push(-1);
    } else if (t === 'patternProperties') {
      tokens.push(WILDCARD);
      keySeg.push(-1);
      i++;
    } else if (t === 'allOf' || t === 'anyOf' || t === 'oneOf' || t === 'dependentSchemas') i++;
    else if (t === 'then' || t === 'else') continue;
    else return null;
  }
  return {
    tokens,
    rewrite: (i, newKey) => {
      if (keySeg[i] === undefined || keySeg[i] < 0) return undefined;
      const copy = segs.slice();
      copy[keySeg[i]] = escapeToken(newKey);
      return '#/' + copy.map((s) => s.replace(/%/g, '%25')).join('/');
    },
  };
}

/** Builds the JSON Forms scope (`#/properties/a/properties/b`) of data tokens relative to a context. */
export function scopeFor(relative: readonly string[]): string {
  if (relative.length === 0) return '#';
  return '#/' + relative.map((t) => (t === WILDCARD ? 'items' : `properties/${escapeToken(t).replace(/%/g, '%25')}`)).join('/');
}

/** Collects every reference in a document (schema walk + UI walk, plus `where` selector matches from the plan). */
export function collectReferences(doc: BuilderDocument, plan?: FormPlan): RawRef[] {
  const out: RawRef[] = [];

  const emitPointer = (
    kind: ReferenceKind,
    area: 'schema' | 'ui',
    path: Path,
    text: string,
    base: readonly string[] | null,
    host: readonly string[] | null,
    element?: UiEntry,
  ): string[] | null => {
    const p = parseRefText(text);
    if (!p) return null;
    const target = resolveRef(p, base);
    if (!target) return null;
    out.push({ kind, area, path, text, target, host, element, rewrite: pointerRewriter(p, base), exact: false });
    return target;
  };

  const walkExpr = (
    e: unknown,
    path: string[],
    base: readonly string[] | null,
    kinds: { ref: ReferenceKind; selector: ReferenceKind },
    area: 'schema' | 'ui',
    host: readonly string[] | null,
    element?: UiEntry,
    inFilter = false,
  ): void => {
    if (Array.isArray(e)) {
      e.forEach((x, i) => walkExpr(x, [...path, String(i)], base, kinds, area, host, element, inFilter));
      return;
    }
    if (!isPlainObject(e)) return;
    const keys = Object.keys(e);
    if (keys.length === 1) {
      const op = keys[0];
      const arg = e[op];
      if (op === 'ref') {
        if (typeof arg === 'string') emitPointer(kinds.ref, area, [...path, 'ref'], arg, base, host, element);
        return;
      }
      if (op === 'literal') return;
      if (op === 'lookup' && isPlainObject(arg)) {
        walkExpr(arg['keys'], [...path, 'lookup', 'keys'], base, kinds, area, host, element, inFilter);
        if ('default' in arg) walkExpr(arg['default'], [...path, 'lookup', 'default'], base, kinds, area, host, element, inFilter);
        return;
      }
      if (AGGREGATES.has(op) && isPlainObject(arg) && !inFilter) {
        let selBase: string[] | null = null;
        if (typeof arg['path'] === 'string') {
          selBase = emitPointer(kinds.selector, area, [...path, op, 'path'], arg['path'], base, host, element);
        }
        if ('filter' in arg) walkExpr(arg['filter'], [...path, op, 'filter'], selBase, kinds, area, host, element, true);
        return;
      }
    }
    for (const k of keys) walkExpr(e[k], [...path, k], base, kinds, area, host, element, inFilter);
  };

  const emitKey = (kind: ReferenceKind, holder: Path, key: string, x: readonly string[]) => {
    out.push({ kind, area: 'schema', path: holder, key, text: key, target: [...x, key], host: x, exact: true });
  };

  type Mode = 'base' | 'conditional' | 'condition';
  const walkSchema = (s: unknown, path: string[], x: readonly string[] | null, mode: Mode, depth: number): void => {
    if (!isPlainObject(s) || depth > 64) return;
    const child = (sub: unknown, p: string[], tokens: readonly string[] | null, m: Mode) => walkSchema(sub, p, tokens, m, depth + 1);
    const childMode: Mode = mode === 'condition' ? 'condition' : 'base';
    const branchMode: Mode = mode === 'condition' ? 'condition' : 'conditional';
    if (s['x-computed'] !== undefined) {
      walkExpr(s['x-computed'], [...path, 'x-computed'], x, { ref: 'computed-ref', selector: 'computed-selector' }, 'schema', x);
    }
    const rules = s['x-rules'];
    if (Array.isArray(rules)) {
      rules.forEach((rule, i) => {
        if (!isPlainObject(rule)) return;
        const at = [...path, 'x-rules', String(i)];
        const kinds = { ref: 'rule-ref', selector: 'rule-selector' } as const;
        if (rule['assert'] !== undefined) walkExpr(rule['assert'], [...at, 'assert'], x, kinds, 'schema', x);
        if (rule['when'] !== undefined) walkExpr(rule['when'], [...at, 'when'], x, kinds, 'schema', x);
        if (typeof rule['path'] === 'string') emitPointer('rule-path', 'schema', [...at, 'path'], rule['path'], x, x);
      });
    }
    const checks = s['x-checks'];
    if (Array.isArray(checks)) {
      checks.forEach((check, i) => {
        if (!isPlainObject(check)) return;
        const at = [...path, 'x-checks', String(i)];
        const kinds = { ref: 'rule-ref', selector: 'rule-selector' } as const;
        if (Array.isArray(check['args']))
          check['args'].forEach((arg, j) => walkExpr(arg, [...at, 'args', String(j)], x, kinds, 'schema', x));
        if (check['when'] !== undefined) walkExpr(check['when'], [...at, 'when'], x, kinds, 'schema', x);
        if (typeof check['path'] === 'string') emitPointer('rule-path', 'schema', [...at, 'path'], check['path'], x, x);
      });
    }
    if (x !== null) {
      const required = s['required'];
      if (Array.isArray(required)) {
        const kind: ReferenceKind = mode === 'base' ? 'required' : mode === 'conditional' ? 'conditional-required' : 'condition';
        required.forEach((r, i) => {
          if (typeof r === 'string') {
            out.push({ kind, area: 'schema', path: [...path, 'required', String(i)], text: r, target: [...x, r], host: x, exact: true });
          }
        });
      }
      const depReq = s['dependentRequired'];
      if (isPlainObject(depReq)) {
        for (const key of Object.keys(depReq)) {
          emitKey('dependent', [...path, 'dependentRequired'], key, x);
          const list = depReq[key];
          if (Array.isArray(list)) {
            list.forEach((r, i) => {
              if (typeof r === 'string') {
                const p = [...path, 'dependentRequired', key, String(i)];
                out.push({ kind: 'dependent', area: 'schema', path: p, text: r, target: [...x, r], host: x, exact: true });
              }
            });
          }
        }
      }
      const depSchemas = s['dependentSchemas'];
      if (isPlainObject(depSchemas)) for (const key of Object.keys(depSchemas)) emitKey('dependent', [...path, 'dependentSchemas'], key, x);
    }
    const depSchemas = s['dependentSchemas'];
    if (isPlainObject(depSchemas)) {
      for (const key of Object.keys(depSchemas)) child(depSchemas[key], [...path, 'dependentSchemas', key], x, branchMode);
    }
    const props = s['properties'];
    if (isPlainObject(props)) {
      for (const key of Object.keys(props)) {
        if (x !== null) emitKey(mode === 'condition' ? 'condition' : 'schema-property', [...path, 'properties'], key, x);
        child(props[key], [...path, 'properties', key], x === null ? null : [...x, key], childMode);
      }
    }
    const star = x === null ? null : [...x, WILDCARD];
    const pattern = s['patternProperties'];
    if (isPlainObject(pattern))
      for (const key of Object.keys(pattern)) child(pattern[key], [...path, 'patternProperties', key], star, childMode);
    for (const k of ['items', 'additionalProperties'] as const) if (s[k] !== undefined) child(s[k], [...path, k], star, childMode);
    if (s['contains'] !== undefined) child(s['contains'], [...path, 'contains'], star, 'condition');
    const prefix = s['prefixItems'];
    if (Array.isArray(prefix))
      prefix.forEach((sub, i) => child(sub, [...path, 'prefixItems', String(i)], x === null ? null : [...x, String(i)], childMode));
    const allOf = s['allOf'];
    if (Array.isArray(allOf)) allOf.forEach((sub, i) => child(sub, [...path, 'allOf', String(i)], x, mode));
    for (const k of ['anyOf', 'oneOf'] as const) {
      const list = s[k];
      if (Array.isArray(list)) list.forEach((sub, i) => child(sub, [...path, k, String(i)], x, branchMode));
    }
    for (const k of ['then', 'else'] as const) if (s[k] !== undefined) child(s[k], [...path, k], x, branchMode);
    for (const k of ['if', 'not'] as const) if (s[k] !== undefined) child(s[k], [...path, k], x, 'condition');
    const defs = s['$defs'];
    if (isPlainObject(defs)) for (const key of Object.keys(defs)) child(defs[key], [...path, '$defs', key], null, 'base');
  };

  walkSchema(doc.schema, [], [], 'base', 0);

  const entries = uiEntries(doc.uiSchema);
  const walkCondition = (c: unknown, path: string[], entry: UiEntry, depth: number): void => {
    if (!isPlainObject(c) || depth > 64) return;
    const conditions = c['conditions'];
    if (Array.isArray(conditions)) conditions.forEach((sub, i) => walkCondition(sub, [...path, 'conditions', String(i)], entry, depth + 1));
    if ('expr' in c) {
      walkExpr(c['expr'], [...path, 'expr'], entry.context, { ref: 'ui-rule-ref', selector: 'ui-rule-selector' }, 'ui', entry.host, entry);
    }
    if (typeof c['scope'] === 'string') emitScope('ui-rule-scope', [...path, 'scope'], c['scope'], entry);
  };
  const emitScope = (kind: ReferenceKind, path: string[], scope: string, entry: UiEntry) => {
    const parsed = parseScope(scope);
    if (!parsed || entry.context === null) return;
    const context = entry.context;
    const target = [...context, ...parsed.tokens];
    out.push({
      kind,
      area: 'ui',
      path,
      text: scope,
      target,
      host: entry.host,
      element: entry,
      rewrite: (k, newKey) => (k < context.length ? undefined : parsed.rewrite(k - context.length, newKey)),
      exact: false,
    });
  };
  for (const entry of entries) {
    const el = entry.element;
    if (entry.type === 'Control' && typeof el['scope'] === 'string')
      emitScope('control-scope', [...entry.path, 'scope'], el['scope'], entry);
    const rule = el['rule'];
    if (isPlainObject(rule)) walkCondition(rule['condition'], [...entry.path, 'rule', 'condition'], entry, 0);
    const list = el['rules'];
    if (Array.isArray(list)) {
      list.forEach((r, i) => {
        if (isPlainObject(r)) walkCondition(r['condition'], [...entry.path, 'rules', String(i), 'condition'], entry, 0);
      });
    }
  }

  if (plan) {
    for (const d of plan.derivations) {
      if (!d.expr) continue;
      for (const sel of d.expr.selectors) {
        if (!sel.where) continue;
        let area: 'schema' | 'ui' = 'schema';
        let path: string[];
        try {
          if (d.at.startsWith('#')) path = parsePointer(d.at.slice(1));
          else {
            area = 'ui';
            path = parsePointer(d.at);
          }
        } catch {
          continue;
        }
        const element = area === 'ui' ? deepestEntry(entries, path) : undefined;
        const host = plan.nodes[d.owner]?.template ?? null;
        for (const t of selectorTargets(plan, sel)) {
          const target = plan.nodes[t].template;
          out.push({ kind: 'selector-match', area, path, text: JSON.stringify(sel.where), target, host, element, exact: false });
        }
      }
    }
  }
  return out;
}

function deepestEntry(entries: readonly UiEntry[], path: readonly string[]): UiEntry | undefined {
  let best: UiEntry | undefined;
  for (const e of entries) {
    if (e.path.length <= path.length && e.path.every((t, i) => path[i] === t) && (!best || e.path.length > best.path.length)) best = e;
  }
  return best;
}

/** References to `tokens` or below. Key-mode records only match exactly; the primary definition is left out. */
export function matchReferences(raws: readonly RawRef[], tokens: readonly string[], primary?: { holder: Path; key: string }): RawRef[] {
  return raws.filter((r) => {
    if (!coversTokens(tokens, r.target)) return false;
    if (r.key !== undefined && r.target.length !== tokens.length) return false;
    if (primary && r.key === primary.key && samePath(r.path, [...primary.holder, 'properties'])) return false;
    return true;
  });
}

export function isInternal(r: RawRef, tokens: readonly string[]): boolean {
  return r.host !== null && coversTokens(tokens, r.host);
}

export function toReference(r: RawRef, tokens: readonly string[]): Reference {
  const fullPath = r.key === undefined ? r.path : [...r.path, r.key];
  let location: ReferenceLocation;
  let at: string;
  if (r.area === 'schema') {
    location = { area: 'schema', path: fullPath };
    at = '#' + formatPointer(fullPath);
  } else {
    const base = r.element?.path ?? [];
    const rel = fullPath.slice(base.length);
    location = { area: 'ui', id: r.element?.id, path: rel, uiPath: fullPath };
    at = `${r.element?.id ?? ''}#${formatPointer(rel)}`;
  }
  return { kind: r.kind, at, text: r.text, target: formatPointer(r.target), internal: isInternal(r, tokens), location };
}

export interface FindReferencesOptions {
  /** Compiled plan of the document (adds `where` selector matches). Compiled on demand when omitted. */
  plan?: FormPlan;
  /** Set to `false` to skip compiling (no `selector-match` results unless `plan` is given). */
  compile?: boolean;
}

/**
 * Every place in the document that refers to the data location `pointer` (a template pointer: `/items/*\/qty`)
 * or to one of its descendants. Works on the JSON, so references are found even when the document has compile
 * errors; the plan only adds `{ where }` selector matches.
 */
export function findReferences(doc: BuilderDocument, pointer: string, options: FindReferencesOptions = {}): Reference[] {
  let tokens: string[];
  try {
    tokens = parsePointer(pointer);
  } catch {
    return [];
  }
  const plan = options.plan ?? (options.compile === false ? undefined : compileForm({ schema: doc.schema, uiSchema: doc.uiSchema }));
  const located = locateField(doc.schema, tokens);
  const primary = located.loc?.holder && located.loc.key !== undefined ? { holder: located.loc.holder, key: located.loc.key } : undefined;
  const seen = new Set<string>();
  const out: Reference[] = [];
  for (const raw of matchReferences(collectReferences(doc, plan), tokens, primary)) {
    const ref = toReference(raw, tokens);
    const key = `${ref.kind}|${ref.at}|${ref.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

/**
 * Rewrites every reference to the renamed location: expressions (absolute and relative refs, selector paths and
 * filters), rule paths, UI scopes, `required`/`dependentRequired` entries and every definition of the property.
 * Relative references from inside the renamed subtree are left as they are (they move with it).
 */
export function renameReferences(
  doc: BuilderDocument,
  tokens: readonly string[],
  newKey: string,
): { schema: BuilderDocument['schema']; uiSchema: BuilderDocument['uiSchema'] } {
  const k = tokens.length - 1;
  let schema: unknown = doc.schema;
  let ui: unknown = doc.uiSchema;
  const keyEdits: RawRef[] = [];
  for (const r of matchReferences(collectReferences(doc), tokens)) {
    if (r.kind === 'selector-match') continue;
    if (r.key !== undefined) {
      if (r.target.length - 1 === k) keyEdits.push(r);
      continue;
    }
    let next: string | undefined;
    if (r.rewrite) next = r.rewrite(k, newKey);
    else if (r.exact && r.target.length - 1 === k) next = newKey;
    if (next === undefined || next === r.text) continue;
    if (r.area === 'schema') schema = setIn(schema, r.path, next);
    else ui = setIn(ui, r.path, next);
  }
  keyEdits.sort((a, b) => b.path.length - a.path.length);
  for (const r of keyEdits) schema = renameKeyIn(schema, r.path, r.key!, newKey);
  return { schema: schema as BuilderDocument['schema'], uiSchema: ui as BuilderDocument['uiSchema'] };
}

export function samePath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}
