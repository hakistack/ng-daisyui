import { diag, FormspecError, hasErrors, type Diagnostic } from '../diagnostics.js';
import type { FormPlan } from '../plan/types.js';
import { applyCommand, applyCommands, describeCommand, type ApplyOptions, type Command, type PatchCommand } from './commands.js';
import {
  compileDocument,
  normalizeDocument,
  parseDocument,
  serializeDocument,
  type BuilderDocument,
  type BuilderDocumentInput,
  type DocumentCompileOptions,
} from './document.js';
import { diffJson } from './json-edit.js';
import { findReferences, type Reference } from './references.js';

export interface BuilderOptions extends DocumentCompileOptions {
  /** Maximum undo steps kept (default 200). */
  historyLimit?: number;
}

export type BuilderEventType = 'execute' | 'undo' | 'redo' | 'replace';

export interface BuilderEvent {
  readonly type: BuilderEventType;
  readonly doc: BuilderDocument;
  /** History label of the step that was executed, undone or redone. */
  readonly label?: string;
}

export type BuilderListener = (event: BuilderEvent) => void;

export interface ExecuteResult {
  /** No error: the commands were applied (or changed nothing). */
  readonly ok: boolean;
  readonly doc: BuilderDocument;
  /** Command diagnostics (compile diagnostics of the new document are in `builder.diagnostics`). */
  readonly diagnostics: readonly Diagnostic[];
}

export interface BuilderHistory {
  /** Labels of undoable steps, oldest first. */
  readonly past: readonly string[];
  /** Labels of redoable steps, next first. */
  readonly future: readonly string[];
}

export interface Builder {
  /** Current document (deep-frozen; a new object after every change). */
  readonly doc: BuilderDocument;
  /** Compiled plan of the current document, compiled lazily and cached per document. */
  readonly plan: FormPlan;
  /** Compile diagnostics of the current document. */
  readonly diagnostics: readonly Diagnostic[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly history: BuilderHistory;
  /** Applies one command, or several as one transaction (one undo step; nothing applied if any command errors). */
  execute(cmd: Command | readonly Command[], label?: string): ExecuteResult;
  undo(): boolean;
  redo(): boolean;
  /** Replaces the whole document (code mode / import). Undoable; clears redo. */
  replace(doc: BuilderDocument | BuilderDocumentInput, label?: string): ExecuteResult;
  /**
   * Parses document text and replaces the document only when it has no error (shape or compile); otherwise the
   * current document is kept and the diagnostics are returned.
   */
  importText(text: string, label?: string): ExecuteResult;
  serialize(): string;
  /** Every place referring to the data location or below it (`findReferences` on the current document). */
  dependentsOf(pointer: string): Reference[];
  subscribe(listener: BuilderListener): () => void;
}

interface Step {
  readonly label: string;
  /** Patch from the document after the step back to the document before it. */
  readonly undo: PatchCommand;
  /** Patch from the document before the step to the document after it. */
  readonly redo: PatchCommand;
}

/** Framework-agnostic builder state: current document, undo/redo history, lazy plan, change notifications. */
export function createBuilder(initial?: BuilderDocument | BuilderDocumentInput, options: BuilderOptions = {}): Builder {
  const { historyLimit = 200, ...compileOptions } = options;
  const applyOptions: ApplyOptions = {
    pluginOps: compileOptions.pluginOps,
    pluginChecks: compileOptions.pluginChecks,
    limits: compileOptions.limits,
  };
  const start = normalizeDocument(initial ?? {}, compileOptions);
  if (!start.doc) {
    const first = start.diagnostics[0];
    throw new FormspecError(first.code, `Invalid initial document: ${first.message}`, first.at);
  }
  let doc = start.doc;
  let past: Step[] = [];
  let future: Step[] = [];
  let cached: { doc: BuilderDocument; plan: FormPlan } | undefined;
  const listeners = new Set<BuilderListener>();

  const planOf = (d: BuilderDocument): FormPlan => {
    if (cached?.doc !== d) cached = { doc: d, plan: compileDocument(d, compileOptions) };
    return cached.plan;
  };

  const emit = (type: BuilderEventType, label?: string) => {
    const event: BuilderEvent = label === undefined ? { type, doc } : { type, doc, label };
    let error: unknown;
    for (const l of [...listeners]) {
      try {
        l(event);
      } catch (e) {
        error ??= e;
      }
    }
    if (error !== undefined) throw error;
  };

  const commit = (next: BuilderDocument, label: string, type: BuilderEventType) => {
    const step: Step = { label, undo: { type: 'patch', ops: diffJson(next, doc) }, redo: { type: 'patch', ops: diffJson(doc, next) } };
    past = [...past, step].slice(-Math.max(1, historyLimit));
    future = [];
    doc = next;
    emit(type, label);
  };

  const replay = (step: Step, direction: 'undo' | 'redo'): boolean => {
    const res = applyCommand(doc, direction === 'undo' ? step.undo : step.redo, applyOptions);
    if (hasErrors(res.diagnostics)) return false;
    doc = res.doc;
    emit(direction, step.label);
    return true;
  };

  const builder: Builder = {
    get doc() {
      return doc;
    },
    get plan() {
      return planOf(doc);
    },
    get diagnostics() {
      return planOf(doc).diagnostics;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get history() {
      return { past: past.map((s) => s.label), future: [...future].reverse().map((s) => s.label) };
    },
    execute(cmd, label) {
      const list = Array.isArray(cmd) ? (cmd as readonly Command[]) : [cmd as Command];
      if (list.length === 0) return { ok: true, doc, diagnostics: [] };
      const res = list.length === 1 ? applyCommand(doc, list[0], applyOptions) : applyCommands(doc, list, applyOptions);
      if (hasErrors(res.diagnostics)) return { ok: false, doc, diagnostics: res.diagnostics };
      if (res.changed)
        commit(
          res.doc,
          label ?? (list.length === 1 ? describeCommand(list[0]) : `${describeCommand(list[0])} (+${list.length - 1})`),
          'execute',
        );
      return { ok: true, doc, diagnostics: res.diagnostics };
    },
    undo() {
      const step = past[past.length - 1];
      if (!step || !replay(step, 'undo')) return false;
      past = past.slice(0, -1);
      future = [...future, step];
      return true;
    },
    redo() {
      const step = future[future.length - 1];
      if (!step || !replay(step, 'redo')) return false;
      future = future.slice(0, -1);
      past = [...past, step];
      return true;
    },
    replace(next, label = 'Replace document') {
      const res = normalizeDocument(next, compileOptions);
      if (!res.doc) return { ok: false, doc, diagnostics: res.diagnostics };
      if (diffJson(doc, res.doc).length) commit(res.doc, label, 'replace');
      return { ok: true, doc, diagnostics: res.diagnostics };
    },
    importText(text, label = 'Import document') {
      const res = parseDocument(text, compileOptions);
      if (!res.doc || hasErrors(res.diagnostics)) {
        const diagnostics = res.doc
          ? res.diagnostics
          : res.diagnostics.length
            ? res.diagnostics
            : [diag('INVALID_SCHEMA', 'Invalid document')];
        return { ok: false, doc, diagnostics };
      }
      const replaced = builder.replace(res.doc, label);
      return { ...replaced, diagnostics: res.diagnostics };
    },
    serialize() {
      return serializeDocument(doc);
    },
    dependentsOf(pointer) {
      return findReferences(doc, pointer, { plan: planOf(doc) });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return builder;
}
