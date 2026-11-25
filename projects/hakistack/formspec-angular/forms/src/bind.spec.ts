import { Component, DestroyRef, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { createFormSessionSync } from '@hakistack/formspec';
import { FormspecSessionRef, injectFormspecSession } from '@hakistack/formspec-angular';

import { bindFormControl, FsBindDirective } from './bind';

const schema = {
  type: 'object',
  properties: {
    email: { type: 'string', minLength: 5 },
    locked: { type: 'boolean' },
    total: { type: 'number', 'x-computed': { add: [1, 1] } },
  },
};

describe('bindFormControl', () => {
  it('syncs both ways without loops and mirrors issues', () => {
    const session = createFormSessionSync({ schema });
    const ref = new FormspecSessionRef(session);
    const control = new FormControl<string | null>(null);
    let emissions = 0;
    control.valueChanges.subscribe(() => emissions++);
    const unbind = bindFormControl(ref, '/email', control);

    control.setValue('abc');
    expect(session.get('/email')).toBe('abc');
    expect(control.errors?.['formspec'][0].keyword).toBe('minLength');
    expect(emissions).toBe(1);

    session.setValue('/email', 'ada@example.com');
    expect(control.value).toBe('ada@example.com');
    expect(control.errors).toBeNull();
    expect(emissions).toBe(1);

    control.setValue('');
    expect(session.get('/email')).toBeUndefined();
    unbind();
    control.setValue('after@unbind.io');
    expect(session.get('/email')).toBeUndefined();
  });

  it('surfaces rejected writes as control errors', () => {
    const ref = new FormspecSessionRef(createFormSessionSync({ schema }));
    const control = new FormControl<number | null>(null);
    bindFormControl(ref, '/total', control);
    expect(control.value).toBe(2);
    control.setValue(5);
    expect(control.errors?.['formspecWrite'][0].code).toBe('COMPUTED_FIELD');
    expect(ref.session.get('/total')).toBe(2);
  });
});

@Component({
  imports: [ReactiveFormsModule, FsBindDirective],
  template: `<input [formControl]="email" [fsBind]="'/email'" [fsSession]="ref" />`,
})
class Host {
  readonly session = createFormSessionSync({ schema }, { data: { email: 'start@x.io' } });
  readonly ref = injectFormspecSession(this.session);
  readonly email = new FormControl<string | null>(null);
  readonly destroyRef = inject(DestroyRef);
}

describe('FsBindDirective', () => {
  it('binds the element control to a session location', async () => {
    TestBed.configureTestingModule({ imports: [Host] });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    await f.whenStable();
    expect(f.componentInstance.email.value).toBe('start@x.io');
    const input = (f.nativeElement as HTMLElement).querySelector('input')!;
    input.value = 'typed@x.io';
    input.dispatchEvent(new Event('input'));
    expect(f.componentInstance.session.get('/email')).toBe('typed@x.io');
  });
});
