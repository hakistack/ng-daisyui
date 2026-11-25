import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import {
  createWalk,
  renderElement,
  REVIEW_STEP,
  type FormWalk,
  type PlanUiElement,
  type RenderNode,
  type WalkOptions,
  type WalkState,
} from '@hakistack/formspec';

import { FORMSPEC_CONFIG, formatLabel } from './config';
import { FsNodeComponent, type FormspecSubmitEvent } from './renderer';
import type { FormspecSessionRef } from './session-ref';

function findElement(el: PlanUiElement, id: string): PlanUiElement | undefined {
  if (el.id === id) return el;
  for (const c of el.elements) {
    const hit = findElement(c, id);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Guided walk over the same session the form view uses (`FormWalk`): switching between `<fs-form>` and
 * `<fs-wizard>` never copies or loses data. Steps come from the UI schema's Categorization; steps hidden by rules
 * are skipped.
 */
@Component({
  selector: 'fs-wizard',
  imports: [FsNodeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let k = classes();
    @let l = labels();
    @if (view(); as w) {
      <nav [attr.aria-label]="l.review">
        <ol [class]="k.steps">
          @for (step of w.steps; track step.id; let i = $index) {
            <li [class]="step.id === w.current.id ? k.step + ' ' + k.stepActive : k.step" [attr.data-status]="step.status">
              <button
                type="button"
                [class]="k.button"
                [disabled]="!canGoTo(step.id)"
                [attr.aria-current]="step.id === w.current.id ? 'step' : null"
                (click)="goTo(step.id)"
              >
                <span class="fs-step-number">{{ i + 1 }}</span> {{ step.review ? l.review : step.label }}
                @if (step.issueCount && step.status === 'invalid') {
                  <span class="fs-badge">{{ step.issueCount }}</span>
                }
              </button>
            </li>
          }
        </ol>
        <p class="fs-progress" aria-live="polite">{{ stepText() }}</p>
      </nav>
      <section #panel class="fs-wizard-panel" tabindex="-1" [attr.aria-label]="w.current.review ? l.review : w.current.label">
        @if (w.current.review) {
          @for (group of w.summary; track group.step.id) {
            <h3>{{ group.step.label }}</h3>
            <dl [class]="k.summary">
              @for (item of group.items; track item.pointer) {
                <dt>{{ item.label }}</dt>
                <dd>{{ display(item.value, item.display) }}</dd>
              }
            </dl>
          }
        } @else if (w.content) {
          <fs-node [node]="w.content" [ref]="ref()" />
        }
      </section>
      <div class="fs-wizard-actions">
        <button type="button" [class]="k.button" [disabled]="w.isFirst" (click)="previous()">{{ l.previous }}</button>
        @if (w.current.review) {
          <button type="button" [class]="k.buttonPrimary" (click)="submit()">{{ l.submit }}</button>
        } @else {
          <button type="button" [class]="k.buttonPrimary" (click)="next()">{{ l.next }}</button>
        }
      </div>
    }
  `,
})
export class FsWizardComponent {
  readonly ref = input.required<FormspecSessionRef>();
  readonly options = input<WalkOptions>({});
  readonly state = input<WalkState | undefined>(undefined);
  readonly submitted = output<FormspecSubmitEvent>();
  readonly stepChange = output<WalkState>();

  private readonly config = inject(FORMSPEC_CONFIG);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly classes = computed(() => this.config.classes);
  protected readonly labels = computed(() => this.config.labels);
  private readonly tick = signal(0);
  private readonly walkSignal = signal<FormWalk | null>(null);

  protected readonly view = computed(() => {
    const walk = this.walkSignal();
    if (!walk) return null;
    this.tick();
    this.ref().version();
    const steps = walk.steps();
    const current = walk.current;
    let content: RenderNode | undefined;
    if (current.id !== REVIEW_STEP) {
      const element = findElement(walk.session.plan.ui, current.id);
      if (element) content = renderElement(walk.session, element, [], { widgets: this.ref().widgets });
    }
    return { steps, current, content, isFirst: walk.isFirst, summary: current.review ? walk.summary() : [] };
  });

  protected readonly stepText = computed(() => {
    const w = this.view();
    if (!w) return '';
    return formatLabel(this.labels().stepOf, { current: w.steps.findIndex((s) => s.id === w.current.id) + 1, total: w.steps.length });
  });

  constructor() {
    effect((onCleanup) => {
      const session = this.ref().session;
      const options = this.options();
      const walk = createWalk(session, options);
      const restoreState = untracked(() => this.state());
      if (restoreState) walk.restore(restoreState);
      const off = walk.subscribe(() => this.tick.update((t) => t + 1));
      this.walkSignal.set(walk);
      onCleanup(() => {
        off();
        walk.dispose();
      });
    });
  }

  private walk(): FormWalk {
    const walk = this.walkSignal();
    if (!walk) throw new Error('fs-wizard is not initialized yet');
    return walk;
  }

  protected canGoTo(id: string): boolean {
    return this.view() !== null && this.walk().canGoTo(id);
  }

  protected goTo(id: string): void {
    if (this.walk().goTo(id)) this.afterMove();
  }

  protected async next(): Promise<void> {
    const ref = this.ref();
    if (ref.hasChecks) await ref.runChecks(this.walk().current.fields);
    const before = this.walk().current.id;
    this.walk().next();
    if (this.walk().current.id !== before) this.afterMove();
    else queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }

  protected previous(): void {
    if (this.walk().previous()) this.afterMove();
  }

  protected async submit(): Promise<void> {
    const ref = this.ref();
    const result = ref.hasChecks ? await ref.validateAsync() : ref.session.validate();
    if (!result.valid) ref.touchAll();
    this.submitted.emit({ valid: result.valid, data: ref.output(), issues: result.issues });
  }

  protected display(value: unknown, text: string): string {
    if (typeof value === 'boolean') return value ? this.labels().yes : this.labels().no;
    return text;
  }

  private afterMove(): void {
    this.stepChange.emit(this.walk().state());
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.fs-wizard-panel')?.focus());
  }
}
