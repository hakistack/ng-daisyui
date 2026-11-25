import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { ControlRender } from '@hakistack/formspec';

import { FORMSPEC_CONFIG } from '../config';
import type { FormspecSessionRef } from '../session-ref';
import { domId, fromInputValue, inputType, optionIndex, optionValue, showIssues, toInputValue } from './codec';

/**
 * Default widget set: semantic, accessible native controls. Labels are bound with `for`, help and errors with
 * `aria-describedby`, invalid state with `aria-invalid`; groups of radios/checkboxes use `fieldset`/`legend`.
 * Styling comes only from `FormspecClasses`.
 */
@Component({
  selector: 'fs-native-widget',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .fs-visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }
  `,
  template: `
    @let c = control();
    @let k = classes();
    <div [class]="k.field" [attr.data-pointer]="c.pointer" [attr.data-widget]="c.widget">
      @switch (c.widget) {
        @case ('checkbox') {
          <label [class]="k.label">
            <input
              type="checkbox"
              [class]="k.checkbox"
              [id]="id()"
              [checked]="c.value === true"
              [disabled]="locked()"
              [attr.aria-readonly]="c.readOnly || null"
              [attr.aria-invalid]="invalid() || null"
              [attr.aria-describedby]="describedBy()"
              (change)="onCheckbox($event)"
              (blur)="touch()"
            />
            {{ c.label }}
            @if (c.required) {
              <span class="fs-required" aria-hidden="true">*</span>
            }
          </label>
        }
        @case ('toggle') {
          <label [class]="k.label">
            <input
              type="checkbox"
              role="switch"
              [class]="k.toggle"
              [id]="id()"
              [checked]="c.value === true"
              [disabled]="locked()"
              [attr.aria-checked]="c.value === true"
              [attr.aria-invalid]="invalid() || null"
              [attr.aria-describedby]="describedBy()"
              (change)="onCheckbox($event)"
              (blur)="touch()"
            />
            {{ c.label }}
          </label>
        }
        @case ('radio') {
          <fieldset
            [attr.aria-describedby]="describedBy()"
            [attr.aria-invalid]="invalid() || null"
            [attr.aria-required]="c.required || null"
          >
            @if (c.showLabel) {
              <legend [class]="k.label">
                {{ c.label }}
                @if (c.required) {
                  <span class="fs-required" aria-hidden="true">*</span>
                }
              </legend>
            }
            @for (choice of c.choices ?? []; track $index) {
              <label>
                <input
                  type="radio"
                  [class]="k.radio"
                  [name]="id()"
                  [value]="$index"
                  [checked]="selectedIndex() === '' + $index"
                  [disabled]="locked()"
                  (change)="onSelect('' + $index)"
                  (blur)="touch()"
                />
                {{ choice.label }}
              </label>
            }
          </fieldset>
        }
        @case ('multiselect') {
          <fieldset [attr.aria-describedby]="describedBy()" [attr.aria-invalid]="invalid() || null">
            @if (c.showLabel) {
              <legend [class]="k.label">{{ c.label }}</legend>
            }
            @for (choice of c.choices ?? []; track $index) {
              <label>
                <input
                  type="checkbox"
                  [class]="k.checkbox"
                  [checked]="isChosen($index)"
                  [disabled]="locked()"
                  (change)="onMulti($index, $event)"
                  (blur)="touch()"
                />
                {{ choice.label }}
              </label>
            }
          </fieldset>
        }
        @default {
          @if (c.showLabel) {
            <label [class]="k.label" [for]="id()">
              {{ c.label }}
              @if (c.required) {
                <span class="fs-required" aria-hidden="true">*</span>
                <span class="fs-visually-hidden">({{ labels().required }})</span>
              }
            </label>
          }
          @switch (c.widget) {
            @case ('textarea') {
              <textarea
                [class]="k.textarea"
                [id]="id()"
                [value]="text()"
                [disabled]="!c.enabled"
                [readOnly]="c.readOnly"
                [required]="c.required"
                [attr.maxlength]="c.maxLength ?? null"
                [attr.placeholder]="c.options.placeholder ?? null"
                [attr.aria-invalid]="invalid() || null"
                [attr.aria-describedby]="describedBy()"
                [attr.aria-label]="c.showLabel ? null : c.label"
                (input)="onText($event)"
                (blur)="touch()"
              ></textarea>
            }
            @case ('select') {
              <select
                [class]="k.select"
                [id]="id()"
                [disabled]="locked()"
                [required]="c.required"
                [attr.aria-invalid]="invalid() || null"
                [attr.aria-describedby]="describedBy()"
                [attr.aria-label]="c.showLabel ? null : c.label"
                (change)="onSelectEvent($event)"
                (blur)="touch()"
              >
                <option value="" [selected]="selectedIndex() === ''">{{ c.options.placeholder ?? '' }}</option>
                @for (choice of c.choices ?? []; track $index) {
                  <option [value]="$index" [selected]="selectedIndex() === '' + $index">{{ choice.label }}</option>
                }
              </select>
            }
            @case ('output') {
              <output [class]="k.input" [id]="id()" [attr.aria-describedby]="describedBy()">{{ text() }}</output>
            }
            @case ('json') {
              <textarea
                [class]="k.textarea"
                [id]="id()"
                [value]="json()"
                [disabled]="!c.enabled"
                [readOnly]="c.readOnly"
                [attr.aria-describedby]="describedBy()"
                (change)="onJson($event)"
                (blur)="touch()"
              ></textarea>
            }
            @case ('group') {
              <textarea
                [class]="k.textarea"
                [id]="id()"
                [value]="json()"
                [disabled]="!c.enabled"
                [readOnly]="c.readOnly"
                [attr.aria-describedby]="describedBy()"
                (change)="onJson($event)"
                (blur)="touch()"
              ></textarea>
            }
            @default {
              <input
                [class]="c.widget === 'range' ? k.range : k.input"
                [type]="type()"
                [id]="id()"
                [value]="text()"
                [disabled]="!c.enabled"
                [readOnly]="c.readOnly"
                [required]="c.required"
                [attr.min]="c.minimum ?? null"
                [attr.max]="c.maximum ?? null"
                [attr.step]="c.widget === 'integer' ? 1 : null"
                [attr.maxlength]="c.maxLength ?? null"
                [attr.minlength]="c.minLength ?? null"
                [attr.placeholder]="c.options.placeholder ?? null"
                [attr.aria-invalid]="invalid() || null"
                [attr.aria-describedby]="describedBy()"
                [attr.aria-label]="c.showLabel ? null : c.label"
                (input)="onText($event)"
                (blur)="touch()"
              />
            }
          }
        }
      }
      @if (help()) {
        <p [class]="k.help" [id]="helpId()">{{ help() }}</p>
      }
      @if (invalid()) {
        <ul [class]="k.error" [id]="errorId()" aria-live="polite">
          @for (issue of c.issues; track $index) {
            <li>{{ issue.message }}</li>
          }
        </ul>
      }
      @if (c.checking) {
        <p [class]="k.help" role="status">{{ labels().checking }}</p>
      }
      @if (jsonError()) {
        <p [class]="k.error" role="alert">{{ labels().invalidJson }}</p>
      }
    </div>
  `,
})
export class FsNativeWidgetComponent {
  readonly control = input.required<ControlRender>();
  readonly ref = input.required<FormspecSessionRef>();

  private readonly config = inject(FORMSPEC_CONFIG);
  protected readonly classes = computed(() => this.config.classes);
  protected readonly labels = computed(() => this.config.labels);
  protected readonly id = computed(() => domId(this.control().key));
  protected readonly helpId = computed(() => domId(this.control().key, 'help'));
  protected readonly errorId = computed(() => domId(this.control().key, 'errors'));
  protected readonly help = computed(() => this.control().options.help ?? this.control().description);
  protected readonly invalid = computed(() => showIssues(this.control(), this.config.showErrors));
  protected readonly describedBy = computed(
    () => [this.help() ? this.helpId() : '', this.invalid() ? this.errorId() : ''].filter(Boolean).join(' ') || null,
  );
  protected readonly type = computed(() => inputType(this.control().widget));
  protected readonly text = computed(() => toInputValue(this.control().widget, this.control().value));
  protected readonly json = computed(() => (this.control().value === undefined ? '' : JSON.stringify(this.control().value, null, 2)));
  protected readonly selectedIndex = computed(() => optionIndex(this.control().choices, this.control().value));
  protected readonly locked = computed(() => !this.control().enabled || this.control().readOnly);
  protected readonly jsonError = signal(false);

  protected touch(): void {
    const ref = this.ref();
    const pointer = this.control().pointer;
    ref.touch(pointer);
    if (ref.hasChecks) void ref.runChecks([pointer]);
  }

  protected onText(event: Event): void {
    const c = this.control();
    this.ref().setValue(c.pointer, fromInputValue(c.widget, (event.target as HTMLInputElement).value));
  }

  protected onCheckbox(event: Event): void {
    this.ref().setValue(this.control().pointer, (event.target as HTMLInputElement).checked);
  }

  protected onSelectEvent(event: Event): void {
    this.onSelect((event.target as HTMLSelectElement).value);
  }

  protected onSelect(index: string): void {
    const c = this.control();
    this.ref().setValue(c.pointer, optionValue(c.choices, index));
  }

  protected isChosen(index: number): boolean {
    const c = this.control();
    const value = c.value;
    if (!Array.isArray(value) || !c.choices) return false;
    const json = JSON.stringify(c.choices[index]?.value);
    return value.some((v) => JSON.stringify(v) === json);
  }

  protected onMulti(index: number, event: Event): void {
    const c = this.control();
    const choices = c.choices ?? [];
    const checked = (event.target as HTMLInputElement).checked;
    const current = new Set(choices.map((_, i) => i).filter((i) => this.isChosen(i)));
    if (checked) current.add(index);
    else current.delete(index);
    const next = choices.filter((_, i) => current.has(i)).map((ch) => ch.value);
    this.ref().setValue(c.pointer, next.length ? next : undefined);
  }

  protected onJson(event: Event): void {
    const raw = (event.target as HTMLTextAreaElement).value.trim();
    if (raw === '') {
      this.ref().setValue(this.control().pointer, undefined);
      return;
    }
    try {
      this.ref().setValue(this.control().pointer, JSON.parse(raw));
      this.jsonError.set(false);
    } catch {
      this.jsonError.set(true);
    }
  }
}
