import { DestroyRef, computed, inject, signal, type Signal } from '@angular/core';
import {
  createWidgetRegistry,
  renderTree,
  type FieldState,
  type FormSession,
  type JsonValue,
  type OutputOptions,
  type RenderResult,
  type SessionChange,
  type ValidationIssue,
  type ValidationResult,
  type WidgetRegistry,
  type WriteOptions,
  type WriteResult,
} from '@hakistack/formspec';

import { FORMSPEC_CONFIG } from './config';

/**
 * Signal view of a formspec session. The session owns every piece of state; this class only turns its change
 * notifications into a `version` signal that computed values depend on, so Angular reads stay fine-grained and
 * there is a single source of truth (no Angular-side copy of the data, no emission loops).
 */
export class FormspecSessionRef {
  private readonly versionSignal = signal(0);
  private readonly lastChange = signal<SessionChange | null>(null);
  private readonly unsubscribe: () => void;
  readonly widgets: WidgetRegistry;

  /** Bumps on every session change. */
  readonly version = this.versionSignal.asReadonly();
  readonly change = this.lastChange.asReadonly();
  readonly tree: Signal<RenderResult>;
  readonly validation: Signal<ValidationResult>;
  readonly valid: Signal<boolean>;
  readonly dirty: Signal<boolean>;
  readonly data: Signal<JsonValue | undefined>;

  constructor(
    readonly session: FormSession,
    widgets?: WidgetRegistry,
  ) {
    this.widgets = widgets ?? createWidgetRegistry();
    this.unsubscribe = session.subscribe((change) => {
      this.lastChange.set(change);
      this.versionSignal.update((v) => v + 1);
    });
    this.tree = computed(() => {
      this.version();
      return renderTree(session, { widgets: this.widgets });
    });
    this.validation = computed(() => {
      this.version();
      return session.validate();
    });
    this.valid = computed(() => this.validation().valid);
    this.dirty = computed(() => {
      this.version();
      return session.dirty;
    });
    this.data = computed(() => {
      this.version();
      return session.data;
    });
  }

  /** Signal of one field's state. Create once (e.g. in a field initializer), read many times. */
  field(pointer: string): Signal<FieldState> {
    return computed(() => {
      this.version();
      return this.session.field(pointer);
    });
  }

  value(pointer: string): Signal<JsonValue | undefined> {
    return computed(() => {
      this.version();
      return this.session.get(pointer);
    });
  }

  setValue(pointer: string, value: unknown, options?: WriteOptions): WriteResult {
    return this.session.setValue(pointer, value, options);
  }

  patch(values: Readonly<Record<string, unknown>>): WriteResult {
    return this.session.patch(values);
  }

  insertItem(arrayPointer: string, value?: unknown, index?: number): WriteResult {
    return this.session.insertItem(arrayPointer, value, index);
  }

  removeItem(itemPointer: string): WriteResult {
    return this.session.removeItem(itemPointer);
  }

  moveItem(arrayPointer: string, from: number, to: number): WriteResult {
    return this.session.moveItem(arrayPointer, from, to);
  }

  touch(pointer: string): void {
    this.session.touch(pointer);
  }

  /** True when the contract declares async checks (`x-checks`). */
  get hasChecks(): boolean {
    return this.session.plan.derivations.some((d) => d.kind === 'check');
  }

  /** Runs the async checks reporting at `pointers` (all when omitted); see `FormSession.runChecks`. */
  runChecks(pointers?: readonly string[], signal?: AbortSignal): Promise<readonly ValidationIssue[]> {
    return this.session.runChecks({ pointers, signal });
  }

  /** Full contract, synchronous and asynchronous parts. */
  validateAsync(signal?: AbortSignal): Promise<ValidationResult> {
    return this.session.validateAsync({ signal });
  }

  touchAll(): void {
    this.session.touchAll();
  }

  output(options?: OutputOptions): JsonValue | undefined {
    return this.session.output(options);
  }

  /** Stops listening to the session. Does not dispose the session (it may be shared). */
  destroy(): void {
    this.unsubscribe();
  }
}

export interface FormspecSessionOptions {
  /** Also dispose the session when the injection context is destroyed. Default `false`. */
  disposeSession?: boolean;
}

/**
 * Creates a `FormspecSessionRef` bound to the current injection context: it stops listening (and optionally
 * disposes the session) when that context is destroyed. Uses the widget registrations from `provideFormspec`.
 */
export function injectFormspecSession(session: FormSession, options: FormspecSessionOptions = {}): FormspecSessionRef {
  const config = inject(FORMSPEC_CONFIG);
  const ref = new FormspecSessionRef(session, createWidgetRegistry(config.registrations));
  inject(DestroyRef).onDestroy(() => {
    ref.destroy();
    if (options.disposeSession) session.dispose();
  });
  return ref;
}
