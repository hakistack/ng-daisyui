import { DestroyRef, Directive, effect, inject, input } from '@angular/core';
import { NgControl, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { jsonEqual, type ValidationIssue } from '@hakistack/formspec';
import type { FormspecSessionRef } from '@hakistack/formspec-angular';

export interface FormspecControlErrors extends ValidationErrors {
  formspec: readonly ValidationIssue[];
}

/**
 * Binds an Angular control to one session location. The session stays the owner: control edits are written through
 * `setValue` (rejected writes surface as a `formspecWrite` error), session changes are pushed into the control
 * without emitting, and the control mirrors the location's issues and enabled state. Returns an unbind function.
 */
export function bindFormControl(ref: FormspecSessionRef, pointer: string, control: AbstractControl, destroyRef?: DestroyRef): () => void {
  let syncing = false;
  const pull = () => {
    const field = ref.session.field(pointer);
    const value = field.value ?? null;
    syncing = true;
    try {
      if (!jsonEqual(value, control.value)) control.setValue(value, { emitEvent: false });
      if (field.enabled && control.disabled) control.enable({ emitEvent: false });
      if (!field.enabled && control.enabled) control.disable({ emitEvent: false });
      control.setErrors(field.issues.length ? ({ formspec: field.issues } satisfies FormspecControlErrors) : null, { emitEvent: false });
    } finally {
      syncing = false;
    }
  };
  pull();
  const sub = control.valueChanges.subscribe((value: unknown) => {
    if (syncing) return;
    const result = ref.setValue(pointer, value === null || value === '' ? undefined : value);
    if (!result.ok) control.setErrors({ formspecWrite: result.diagnostics }, { emitEvent: false });
    else ref.touch(pointer);
  });
  const off = ref.session.subscribe(pull);
  const unbind = () => {
    sub.unsubscribe();
    off();
  };
  destroyRef?.onDestroy(unbind);
  return unbind;
}

/** Validator view of a location's issues, for controls that are not bound with `bindFormControl`. */
export function formspecValidator(ref: FormspecSessionRef, pointer: string): () => FormspecControlErrors | null {
  return () => {
    const issues = ref.session.field(pointer).issues;
    return issues.length ? { formspec: issues } : null;
  };
}

/**
 * `<input [formControl]="ctrl" [fsBind]="'/email'" [fsSession]="ref">` — binds whatever form control directive is on
 * the element (formControl, formControlName, ngModel) to a session location.
 */
@Directive({ selector: '[fsBind]' })
export class FsBindDirective {
  readonly fsBind = input.required<string>();
  readonly fsSession = input.required<FormspecSessionRef>();
  private readonly ngControl = inject(NgControl, { self: true });

  constructor() {
    effect((onCleanup) => {
      const control = this.ngControl.control;
      if (!control) return;
      onCleanup(bindFormControl(this.fsSession(), this.fsBind(), control));
    });
  }
}
