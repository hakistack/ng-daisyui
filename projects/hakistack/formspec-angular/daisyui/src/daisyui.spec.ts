import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { createFormSessionSync } from '@hakistack/formspec';
import { FORMSPEC_CONFIG, FsFormComponent, injectFormspecSession } from '@hakistack/formspec-angular';

import { DAISYUI_CLASSES, FsDaisyDateComponent, FsDaisySelectComponent, provideFormspecDaisyUi } from './daisyui';

@Component({
  imports: [FsFormComponent],
  template: `<fs-form [ref]="ref" />`,
})
class Host {
  readonly session = createFormSessionSync(
    {
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string', title: 'Name' },
          plan: {
            title: 'Plan',
            oneOf: [
              { const: 1, title: 'Free' },
              { const: 2, title: 'Pro' },
            ],
          },
          tags: { type: 'array', title: 'Tags', items: { enum: ['a', 'b'] } },
          start: { type: 'string', title: 'Start', format: 'date' },
        },
      },
    },
    { data: { plan: 2, start: '2026-05-01' } },
  );
  readonly ref = injectFormspecSession(this.session);
}

describe('provideFormspecDaisyUi', () => {
  it('uses daisyUI classes and ng-daisyui components for options and dates', async () => {
    TestBed.configureTestingModule({ imports: [Host], providers: [provideHttpClient(), provideFormspecDaisyUi()] });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    expect(TestBed.inject(FORMSPEC_CONFIG).classes.input).toBe(DAISYUI_CLASSES.input);
    expect(root.querySelector('[data-pointer="/name"] input')?.className).toContain('input');
    expect(root.querySelectorAll('hk-select')).toHaveLength(2);
    expect(root.querySelector('hk-datepicker')).not.toBeNull();
  });

  it('maps select keys and dates back to contract values', () => {
    TestBed.configureTestingModule({ imports: [Host], providers: [provideHttpClient(), provideFormspecDaisyUi()] });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const session = f.componentInstance.session;
    const select = f.debugElement.queryAll(By.directive(FsDaisySelectComponent)).map((d) => d.componentInstance as FsDaisySelectComponent);
    (select[0] as unknown as { onChange(v: string | null): void }).onChange('0');
    expect(session.get('/plan')).toBe(1);
    (select[1] as unknown as { onChange(v: string[]): void }).onChange(['1']);
    expect(session.get('/tags')).toEqual(['b']);
    const date = f.debugElement.query(By.directive(FsDaisyDateComponent)).componentInstance as unknown as {
      onChange(v: Date | null): void;
    };
    date.onChange(new Date(2026, 0, 9));
    expect(session.get('/start')).toBe('2026-01-09');
    date.onChange(null);
    expect(session.get('/start')).toBeUndefined();
  });
});

describe('daisyUI widgets ignore non-edits', () => {
  it('does not mark a field touched when the component reports the value it was given', () => {
    TestBed.configureTestingModule({ imports: [Host], providers: [provideHttpClient(), provideFormspecDaisyUi()] });
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const session = f.componentInstance.session;
    const date = f.debugElement.query(By.directive(FsDaisyDateComponent)).componentInstance as unknown as {
      onChange(v: Date | null): void;
    };
    date.onChange(new Date(2026, 4, 1));
    expect(session.isTouched('/start')).toBe(false);
    const select = f.debugElement.queryAll(By.directive(FsDaisySelectComponent))[0].componentInstance as unknown as {
      onChange(v: string | null): void;
    };
    select.onChange('1');
    expect(session.isTouched('/plan')).toBe(false);
  });
});
