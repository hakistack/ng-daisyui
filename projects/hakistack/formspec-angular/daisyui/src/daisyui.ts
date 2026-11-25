import { ChangeDetectionStrategy, Component, Directive, computed, inject, input, type EnvironmentProviders } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatepickerComponent, SelectComponent, type SelectOption } from '@hakistack/ng-daisyui';
import { jsonEqual, type ControlRender } from '@hakistack/formspec';
import {
  FORMSPEC_CONFIG,
  domId,
  provideFormspec,
  showIssues,
  type FormspecClasses,
  type FormspecSessionRef,
} from '@hakistack/formspec-angular';

/** daisyUI 5 classes for the semantic renderer. Add `@source` for this package to your Tailwind entry. */
export const DAISYUI_CLASSES: FormspecClasses = {
  form: 'flex flex-col gap-4',
  vertical: 'flex flex-col gap-4',
  horizontal: 'flex flex-wrap items-start gap-4 [&>*]:min-w-48 [&>*]:flex-1',
  group: 'fieldset rounded-box border border-base-300 bg-base-100 p-4',
  legend: 'fieldset-legend',
  tabs: 'tabs tabs-border',
  // daisyUI's default inactive tab colour is below 4.5:1 on several themes.
  tab: 'tab gap-2 text-base-content/80',
  tabActive: 'tab-active',
  panel: 'pt-4',
  section: 'rounded-box border border-base-300 p-4',
  field: 'flex flex-col gap-1',
  label: 'label flex items-center gap-2 text-sm font-medium text-base-content',
  input: 'input w-full',
  textarea: 'textarea w-full',
  select: 'select w-full',
  checkbox: 'checkbox checkbox-primary',
  toggle: 'toggle toggle-primary',
  radio: 'radio radio-primary',
  range: 'range range-primary',
  help: 'text-xs text-base-content/70',
  error: 'text-sm text-error',
  button: 'btn btn-sm',
  buttonPrimary: 'btn btn-sm btn-primary',
  arrayItem: 'flex flex-col gap-2 rounded-box border border-base-300 p-3',
  steps: 'steps w-full',
  step: 'step',
  stepActive: 'step-primary',
  summary: 'grid grid-cols-[auto_1fr] gap-x-4 gap-y-1',
};

@Directive()
abstract class DaisyWidget {
  readonly control = input.required<ControlRender>();
  readonly ref = input.required<FormspecSessionRef>();
  protected readonly config = inject(FORMSPEC_CONFIG);
  protected readonly id = computed(() => domId(this.control().key));
  protected readonly errorId = computed(() => domId(this.control().key, 'errors'));
  protected readonly invalid = computed(() => showIssues(this.control(), this.config.showErrors));
  protected readonly locked = computed(() => !this.control().enabled || this.control().readOnly);
}

/** `select` / `multiselect` through ng-daisyui's `hk-select` (search turns on for long lists). */
@Component({
  selector: 'fs-daisy-select',
  imports: [FormsModule, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = control();
    <div [class]="config.classes.field">
      @if (c.showLabel) {
        <label [class]="config.classes.label" [for]="id()"
          >{{ c.label }}
          @if (c.required) {
            <span aria-hidden="true">*</span>
          }
        </label>
      }
      <hk-select
        [id]="id()"
        [options]="options()"
        [multiple]="multiple()"
        [enableSearch]="options().length > 8"
        [disabled]="locked()"
        [allowClear]="!c.required"
        [placeholder]="c.options.placeholder ?? ''"
        [ngModel]="selected()"
        (ngModelChange)="onChange($event)"
        [color]="invalid() ? 'error' : null"
      />
      @if (invalid()) {
        <ul [class]="config.classes.error" [id]="errorId()" aria-live="polite">
          @for (issue of c.issues; track $index) {
            <li>{{ issue.message }}</li>
          }
        </ul>
      }
    </div>
  `,
})
export class FsDaisySelectComponent extends DaisyWidget {
  protected readonly multiple = computed(() => this.control().widget === 'multiselect');
  protected readonly options = computed<SelectOption<string>[]>(() =>
    (this.control().choices ?? []).map((ch, i) => ({ label: ch.label, value: String(i) })),
  );
  protected readonly selected = computed<string | string[] | null>(() => {
    const c = this.control();
    const keyOf = (v: unknown) => {
      const i = (c.choices ?? []).findIndex((ch) => JSON.stringify(ch.value) === JSON.stringify(v));
      return i < 0 ? null : String(i);
    };
    if (this.multiple()) return Array.isArray(c.value) ? c.value.map(keyOf).filter((x): x is string => x !== null) : [];
    return c.value === undefined ? null : keyOf(c.value);
  });

  protected onChange(value: string | string[] | null): void {
    const c = this.control();
    const choices = c.choices ?? [];
    const pick = (k: string) => choices[Number(k)]?.value;
    const next = Array.isArray(value)
      ? value.length
        ? value.map(pick)
        : undefined
      : value === null || value === ''
        ? undefined
        : pick(value);
    // hk-select reports its initial value through the control accessor: an unchanged value is not an edit.
    if (jsonEqual(next ?? null, c.value ?? null)) return;
    this.ref().setValue(c.pointer, next);
    this.ref().touch(c.pointer);
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `date` / `datetime` through ng-daisyui's `hk-datepicker`. Stores RFC 3339 strings (`YYYY-MM-DD` / ISO instant). */
@Component({
  selector: 'fs-daisy-date',
  imports: [FormsModule, DatepickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = control();
    <div [class]="config.classes.field">
      @if (c.showLabel) {
        <label [class]="config.classes.label" [for]="id()"
          >{{ c.label }}
          @if (c.required) {
            <span aria-hidden="true">*</span>
          }
        </label>
      }
      <hk-datepicker
        [controlId]="id()"
        [showTime]="c.widget === 'datetime'"
        [disabled]="locked()"
        [required]="c.required"
        [placeholder]="c.options.placeholder ?? ''"
        [ngModel]="date()"
        (ngModelChange)="onChange($event)"
      />
      @if (invalid()) {
        <ul [class]="config.classes.error" [id]="errorId()" aria-live="polite">
          @for (issue of c.issues; track $index) {
            <li>{{ issue.message }}</li>
          }
        </ul>
      }
    </div>
  `,
})
export class FsDaisyDateComponent extends DaisyWidget {
  protected readonly date = computed<Date | null>(() => {
    const v = this.control().value;
    if (typeof v !== 'string') return null;
    const d = this.control().widget === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  });

  protected onChange(value: Date | null): void {
    const c = this.control();
    let next: string | undefined;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      next = c.widget === 'date' ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : value.toISOString();
    }
    // hk-datepicker reports its initial value on load: an unchanged value is not an edit (no touch).
    if ((next ?? null) === (c.value ?? null)) return;
    this.ref().setValue(c.pointer, next);
    this.ref().touch(c.pointer);
  }
}

/**
 * ng-daisyui look for formspec: daisyUI classes on every semantic element, `hk-select` for options and
 * `hk-datepicker` for dates. Everything else stays the accessible native widget set.
 */
export function provideFormspecDaisyUi(): EnvironmentProviders {
  return provideFormspec({
    classes: DAISYUI_CLASSES,
    widgets: {
      select: FsDaisySelectComponent,
      multiselect: FsDaisySelectComponent,
      date: FsDaisyDateComponent,
      datetime: FsDaisyDateComponent,
    },
  });
}
