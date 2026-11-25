import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Type,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { ArrayRender, CategorizationRender, ControlRender, JsonValue, RenderNode, ValidationIssue } from '@hakistack/formspec';

import { FORMSPEC_CONFIG, type WidgetEntry } from './config';
import type { FormspecSessionRef } from './session-ref';
import { domId } from './widgets/codec';
import { FsNativeWidgetComponent } from './widgets/native-widget.component';

const loaded = new Map<() => Promise<Type<unknown>>, Type<unknown>>();

/** Renders the component registered for a control's widget id (lazy entries are loaded once and cached). */
@Component({
  selector: 'fs-widget-outlet',
  imports: [NgComponentOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (component(); as type) {
      <ng-container *ngComponentOutlet="type; inputs: inputs()" />
    }
  `,
})
export class FsWidgetOutletComponent {
  readonly control = input.required<ControlRender | ArrayRender>();
  readonly ref = input.required<FormspecSessionRef>();
  private readonly config = inject(FORMSPEC_CONFIG);
  private readonly lazy = signal<Type<unknown> | null>(null);

  protected readonly entry = computed<WidgetEntry>(() => {
    const c = this.control();
    return this.config.widgets[c.widget] ?? (c.kind === 'array' ? FsArrayComponent : FsNativeWidgetComponent);
  });
  protected readonly component = computed(() => {
    const e = this.entry();
    return 'load' in e ? this.lazy() : e;
  });
  protected readonly inputs = computed(() => ({ control: this.control(), ref: this.ref() }));

  constructor() {
    effect(() => {
      const e = this.entry();
      if (!('load' in e)) return;
      const cached = loaded.get(e.load);
      if (cached) {
        this.lazy.set(cached);
        return;
      }
      e.load().then((type) => {
        loaded.set(e.load, type);
        this.lazy.set(type);
      });
    });
  }
}

/** Default array widget: one detail layout per item, with add / remove / reorder actions. */
@Component({
  selector: 'fs-array',
  imports: [forwardRef(() => FsNodeComponent)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let a = control();
    @let k = classes();
    <fieldset [class]="k.group" [attr.aria-describedby]="a.issues.length ? errorId() : null">
      @if (a.showLabel) {
        <legend [class]="k.legend">{{ a.label }}</legend>
      }
      @for (item of a.items; track item.pointer; let first = $first, last = $last) {
        <div [class]="k.arrayItem" role="group" [attr.aria-label]="labels().item + ' ' + (item.index + 1)">
          <fs-node [node]="item.content" [ref]="ref()" />
          @if (a.enabled && !a.readOnly) {
            <div class="fs-array-actions">
              <button type="button" [class]="k.button" [disabled]="first" (click)="move(item.index, -1)">{{ labels().moveUp }}</button>
              <button type="button" [class]="k.button" [disabled]="last" (click)="move(item.index, 1)">{{ labels().moveDown }}</button>
              <button type="button" [class]="k.button" [disabled]="!a.canRemove" (click)="remove(item.pointer)">
                {{ labels().remove }}
              </button>
            </div>
          }
        </div>
      } @empty {
        <p [class]="k.help">{{ labels().noItems }}</p>
      }
      @if (a.canAdd) {
        <button type="button" [class]="k.button" (click)="add()">{{ labels().add }}</button>
      }
      @if (a.issues.length && a.touched) {
        <ul [class]="k.error" [id]="errorId()" aria-live="polite">
          @for (issue of ownIssues(); track $index) {
            <li>{{ issue.message }}</li>
          }
        </ul>
      }
    </fieldset>
  `,
})
export class FsArrayComponent {
  readonly control = input.required<ArrayRender>();
  readonly ref = input.required<FormspecSessionRef>();
  private readonly config = inject(FORMSPEC_CONFIG);
  protected readonly classes = computed(() => this.config.classes);
  protected readonly labels = computed(() => this.config.labels);
  protected readonly errorId = computed(() => domId(this.control().key, 'errors'));
  protected readonly ownIssues = computed<ValidationIssue[]>(() =>
    this.control().issues.filter((i) => i.pointer === this.control().pointer),
  );

  protected add(): void {
    this.ref().insertItem(this.control().pointer);
    this.ref().touch(this.control().pointer);
  }

  protected remove(pointer: string): void {
    this.ref().removeItem(pointer);
  }

  protected move(index: number, delta: number): void {
    this.ref().moveItem(this.control().pointer, index, index + delta);
  }
}

/** Recursive renderer for one semantic render node. */
@Component({
  selector: 'fs-node',
  imports: [FsWidgetOutletComponent, forwardRef(() => FsNodeComponent)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let n = node();
    @let k = classes();
    @switch (n.kind) {
      @case ('layout') {
        @if (n.type === 'Group') {
          <fieldset [class]="k.group" [disabled]="!n.enabled">
            @if (n.label) {
              <legend [class]="k.legend">{{ n.label }}</legend>
            }
            @for (child of n.children; track child.key) {
              <fs-node [node]="child" [ref]="ref()" />
            }
          </fieldset>
        } @else {
          <div [class]="n.type === 'HorizontalLayout' ? k.horizontal : k.vertical">
            @for (child of n.children; track child.key) {
              <fs-node [node]="child" [ref]="ref()" />
            }
          </div>
        }
      }
      @case ('categorization') {
        @if (n.variant === 'accordion') {
          @for (cat of n.categories; track cat.key) {
            <details [class]="k.section" [open]="$first">
              <summary>
                {{ cat.label }}
                @if (issueCount(cat)) {
                  <span class="fs-badge">{{ issueCount(cat) }}</span>
                }
              </summary>
              <fs-node [node]="cat" [ref]="ref()" />
            </details>
          }
        } @else if (n.variant === 'sections') {
          @for (cat of n.categories; track cat.key) {
            <section [class]="k.section" [attr.aria-labelledby]="tabId(cat.key)">
              <h3 [id]="tabId(cat.key)">{{ cat.label }}</h3>
              <fs-node [node]="cat" [ref]="ref()" />
            </section>
          }
        } @else {
          <div [class]="k.tabs" role="tablist" [attr.aria-label]="n.label ?? null">
            @for (cat of n.categories; track cat.key; let i = $index) {
              <button
                type="button"
                role="tab"
                [id]="tabId(cat.key)"
                [class]="i === active() ? k.tab + ' ' + k.tabActive : k.tab"
                [attr.aria-selected]="i === active()"
                [attr.aria-controls]="panelId(cat.key)"
                [tabIndex]="i === active() ? 0 : -1"
                (click)="active.set(i)"
                (keydown)="onTabKey($event, n)"
              >
                @if (n.variant === 'stepper') {
                  <span class="fs-step-number">{{ i + 1 }}</span>
                }
                {{ cat.label }}
                @if (issueCount(cat)) {
                  <span class="fs-badge">{{ issueCount(cat) }}</span>
                }
              </button>
            }
          </div>
          @for (cat of n.categories; track cat.key; let i = $index) {
            @if (i === active()) {
              <div role="tabpanel" [class]="k.panel" [id]="panelId(cat.key)" [attr.aria-labelledby]="tabId(cat.key)" tabindex="0">
                <fs-node [node]="cat" [ref]="ref()" />
              </div>
            }
          }
        }
      }
      @case ('category') {
        <div [class]="k.vertical">
          @for (child of n.children; track child.key) {
            <fs-node [node]="child" [ref]="ref()" />
          }
        </div>
      }
      @case ('label') {
        <p class="fs-text">{{ n.text }}</p>
      }
      @case ('invalid') {
        <p [class]="k.error" role="alert">{{ n.message }}</p>
      }
      @default {
        <fs-widget-outlet [control]="asControl(n)" [ref]="ref()" />
      }
    }
  `,
})
export class FsNodeComponent {
  readonly node = input.required<RenderNode>();
  readonly ref = input.required<FormspecSessionRef>();
  private readonly config = inject(FORMSPEC_CONFIG);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly classes = computed(() => this.config.classes);
  protected readonly active = signal(0);

  protected tabId(key: string): string {
    return domId(key, 'tab');
  }

  protected panelId(key: string): string {
    return domId(key, 'panel');
  }

  protected asControl(n: RenderNode): ControlRender | ArrayRender {
    return n as ControlRender | ArrayRender;
  }

  protected issueCount(n: RenderNode): number {
    return n.kind === 'category' ? n.issueCount : 0;
  }

  protected onTabKey(event: KeyboardEvent, n: CategorizationRender): void {
    const count = n.categories.length;
    const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const step = keys[event.key];
    const next = step === -Infinity ? 0 : step === Infinity ? count - 1 : (this.active() + step + count) % count;
    this.active.set(next);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`#${domId(n.categories[next].key, 'tab')}`)?.focus());
  }
}

export interface FormspecSubmitEvent {
  readonly valid: boolean;
  readonly data: JsonValue | undefined;
  readonly issues: readonly ValidationIssue[];
}

/**
 * Renders a whole session. Buttons are yours: project them (`<button type="submit">`) and listen to `submitted`,
 * which fires on every submit with the validation result; invalid submits also mark every field touched.
 */
@Component({
  selector: 'fs-form',
  imports: [FsNodeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [class]="classes().form" novalidate (submit)="onSubmit($event)">
      <fs-node [node]="ref().tree().root" [ref]="ref()" />
      <ng-content />
    </form>
  `,
})
export class FsFormComponent {
  readonly ref = input.required<FormspecSessionRef>();
  readonly submitted = output<FormspecSubmitEvent>();
  private readonly config = inject(FORMSPEC_CONFIG);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly classes = computed(() => this.config.classes);

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    const ref = this.ref();
    const result = ref.hasChecks ? await ref.validateAsync() : ref.session.validate();
    if (!result.valid) {
      ref.touchAll();
      queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    }
    this.submitted.emit({ valid: result.valid, data: ref.output(), issues: result.issues });
  }
}
