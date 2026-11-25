/**
 * Formspec Lab — live sessions on the example contracts of @hakistack/formspec.
 *
 * The contracts are fetched over HTTP from `formspec-examples/` (angular.json copies
 * projects/hakistack/formspec/examples/*.manifest.json there for the docs app); apps never import package sources.
 * One session per scenario, shown either by `<fs-form>` or `<fs-wizard>` — both read the same session, so switching
 * views never copies or loses data. Data typed into a scenario is kept while you visit others.
 *
 * Needs `provideFormspecDaisyUi()` (environment providers) on its route: see projects/demo/src/app/formspec-lab.routes.ts.
 * Routed in the daisyUI 5 docs app only.
 */
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Title } from '@angular/platform-browser';
import {
  compileForm,
  createFormSession,
  createWidgetRegistry,
  diffContracts,
  hasErrors,
  migrateData,
  type ContractDiff,
  type FormManifest,
  type JsonValue,
  type MigrationResult,
  type WalkOptions,
} from '@hakistack/formspec';
import { FORMSPEC_CONFIG, FsFormComponent, FsWizardComponent, type FormspecSubmitEvent } from '@hakistack/formspec-angular';
import { PRODUCT_BRANDS, pageById } from '@shared-demos/platform/catalog/pages';
import { DocsLocaleService, LocalizePipe, localize } from '@shared-demos/platform/i18n/docs-locale.service';

import { FormspecLabInspectorComponent } from './formspec-lab-inspector.component';
import {
  SAMPLE_V1_DATA,
  SCENARIOS,
  TimedSessionRef,
  asManifest,
  type LabState,
  type LastWrite,
  type ScenarioId,
} from './formspec-lab.helpers';

interface Fetched {
  readonly manifest: FormManifest;
  readonly bytes: number;
  readonly fetchMs: number;
}

interface Migration {
  readonly fromSession: boolean;
  readonly result: MigrationResult;
}

const T = {
  scenario: { en: 'Contract', es: 'Contrato' },
  view: { en: 'View', es: 'Vista' },
  form: { en: 'Form', es: 'Formulario' },
  wizard: { en: 'Wizard', es: 'Asistente' },
  freeNav: { en: 'Free navigation', es: 'Navegación libre' },
  loading: { en: 'Loading contract…', es: 'Cargando contrato…' },
  submit: { en: 'Submit', es: 'Enviar' },
  reset: { en: 'Reset', es: 'Restablecer' },
  submitValid: { en: 'Submitted: the data is valid.', es: 'Enviado: los datos son válidos.' },
  submitInvalid: { en: 'Not valid: issue(s) to fix —', es: 'No es válido: errores por corregir —' },
  served: {
    en: 'Contracts are fetched over HTTP from formspec-examples/ — the same JSON files the package tests use.',
    es: 'Los contratos se descargan por HTTP desde formspec-examples/, los mismos archivos JSON que usan las pruebas del paquete.',
  },
  versions: { en: 'Inspection v1 → v2', es: 'Inspección v1 → v2' },
  changes: { en: 'Contract changes', es: 'Cambios del contrato' },
  breaking: { en: 'Breaking', es: 'Incompatible' },
  nonBreaking: { en: 'Non-breaking', es: 'Compatible' },
  declared: { en: 'declared in migratesFrom', es: 'declarado en migratesFrom' },
  diffSummary: { en: 'added · removed · renamed · changed', es: 'añadidos · eliminados · renombrados · cambiados' },
  kind: { en: 'Change', es: 'Cambio' },
  pointer: { en: 'Pointer', es: 'Puntero' },
  impact: { en: 'Impact', es: 'Impacto' },
  reason: { en: 'Reason', es: 'Motivo' },
  migrate: { en: 'Migrate v1 data', es: 'Migrar datos de la v1' },
  migrateHelp: {
    en: 'Applies v2.migratesFrom.operations to the data of your Inspection v1 session if you edited it (otherwise to sample v1 data with a finding) and validates the result against v2.',
    es: 'Aplica v2.migratesFrom.operations a los datos de tu sesión de Inspección v1 si la editaste (si no, a datos de ejemplo de la v1 con un hallazgo) y valida el resultado contra la v2.',
  },
  sourceSession: { en: 'Source: your Inspection v1 session.', es: 'Origen: tu sesión de Inspección v1.' },
  sourceSample: { en: 'Source: sample v1 data.', es: 'Origen: datos de ejemplo de la v1.' },
  renamed: { en: 'Renamed', es: 'Renombrados' },
  added: { en: 'Added', es: 'Añadidos' },
  removed: { en: 'Removed', es: 'Eliminados' },
  converted: { en: 'Converted', es: 'Convertidos' },
  loss: { en: 'Potential data loss', es: 'Posible pérdida de datos' },
  manual: { en: 'Manual decisions', es: 'Decisiones manuales' },
  validation: { en: 'Validation against v2', es: 'Validación contra la v2' },
  none: { en: 'none', es: 'ninguno' },
  load: { en: 'Load migrated data into this session', es: 'Cargar los datos migrados en esta sesión' },
  loaded: { en: 'Migrated data loaded into the v2 session.', es: 'Datos migrados cargados en la sesión v2.' },
};

@Component({
  selector: 'app-formspec-lab-demo',
  imports: [FsFormComponent, FsWizardComponent, FormspecLabInspectorComponent, LocalizePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let l = lang();
    <div class="space-y-6">
      <header class="space-y-2">
        <h1 class="text-3xl font-semibold tracking-tight lg:text-4xl">{{ page?.title | loc: l }}</h1>
        <p class="max-w-3xl text-lg leading-relaxed text-base-content/80">{{ page?.summary | loc: l }}</p>
        <p class="text-sm text-base-content/70">{{ t.served | loc: l }}</p>
      </header>

      <div class="flex flex-wrap items-start gap-6">
        <fieldset>
          <legend class="mb-1 text-sm font-medium">{{ t.scenario | loc: l }}</legend>
          <div class="join flex-wrap">
            @for (sc of scenarios; track sc.id) {
              <input
                class="join-item btn btn-sm"
                type="radio"
                name="fs-lab-scenario"
                [value]="sc.id"
                [checked]="sc.id === scenario()"
                [attr.aria-label]="sc.label | loc: l"
                (change)="select(sc.id)"
              />
            }
          </div>
        </fieldset>
        <fieldset>
          <legend class="mb-1 text-sm font-medium">{{ t.view | loc: l }}</legend>
          <div class="join">
            <input
              class="join-item btn btn-sm"
              type="radio"
              name="fs-lab-view"
              value="form"
              [checked]="view() === 'form'"
              [attr.aria-label]="t.form | loc: l"
              (change)="view.set('form')"
            />
            <input
              class="join-item btn btn-sm"
              type="radio"
              name="fs-lab-view"
              value="wizard"
              [checked]="view() === 'wizard'"
              [attr.aria-label]="t.wizard | loc: l"
              (change)="view.set('wizard')"
            />
          </div>
        </fieldset>
        @if (view() === 'wizard') {
          <label class="mt-6 flex items-center gap-2 text-sm">
            <input type="checkbox" class="checkbox checkbox-sm" [checked]="freeNavigation()" (change)="toggleFree($event)" />
            {{ t.freeNav | loc: l }}
          </label>
        }
      </div>

      <p class="text-sm text-base-content/70">{{ scenarioNote() | loc: l }}</p>

      @if (error(); as e) {
        <div role="alert" class="alert alert-error">{{ e }}</div>
      }

      <div class="grid gap-6 xl:grid-cols-2" [attr.aria-busy]="loading()">
        <section class="min-w-0 rounded-box border border-base-300 bg-base-100 p-4" aria-labelledby="fs-lab-form-title">
          <h2 id="fs-lab-form-title" class="mb-3 text-base font-semibold">
            {{ state()?.manifest?.title ?? (t.form | loc: l) }}
            @if (state(); as s) {
              <span class="ml-1 font-mono text-xs font-normal text-base-content/70">{{ s.manifest.id }}&#64;{{ s.manifest.version }}</span>
            }
          </h2>
          @if (loading()) {
            <p class="flex items-center gap-2 text-sm" role="status">
              <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>{{ t.loading | loc: l }}
            </p>
          }
          @if (state(); as s) {
            @if (view() === 'form') {
              <fs-form [ref]="s.ref" (submitted)="onSubmitted($event)">
                <div class="flex flex-wrap gap-2">
                  <button type="submit" class="btn btn-primary btn-sm">{{ t.submit | loc: l }}</button>
                  <button type="button" class="btn btn-ghost btn-sm" (click)="reset()">{{ t.reset | loc: l }}</button>
                </div>
              </fs-form>
            } @else {
              <fs-wizard [ref]="s.ref" [options]="wizardOptions()" (submitted)="onSubmitted($event)" />
            }
            <p class="mt-3 text-sm" aria-live="polite">{{ submitMessage() }}</p>
          }
        </section>

        @if (state(); as s) {
          <app-formspec-lab-inspector [state]="s" [lastWrite]="lastWrite()" [lang]="l" />
        }
      </div>

      @if (diff(); as d) {
        <section class="space-y-4 rounded-box border border-base-300 bg-base-100 p-4" aria-labelledby="fs-lab-versions-title">
          <h2 id="fs-lab-versions-title" class="text-base font-semibold">{{ t.versions | loc: l }}</h2>
          <p class="text-sm">
            <span
              class="badge badge-sm"
              [class]="{
                'border-error/30 bg-error/10 text-error': d.breaking,
                'border-success/30 bg-success/10 text-success': !d.breaking,
              }"
              >{{ (d.breaking ? t.breaking : t.nonBreaking) | loc: l }}</span
            >
            <span class="ml-2">
              {{ d.summary.added }} · {{ d.summary.removed }} · {{ d.summary.renamed }} · {{ d.summary.changed }}
              <span class="text-base-content/70">({{ t.diffSummary | loc: l }})</span>
            </span>
          </p>
          <div class="max-h-80 overflow-auto" tabindex="0" role="region" [attr.aria-label]="t.changes | loc: l">
            <table class="table table-xs">
              <thead>
                <tr>
                  <th scope="col">{{ t.kind | loc: l }}</th>
                  <th scope="col">{{ t.pointer | loc: l }}</th>
                  <th scope="col">{{ t.impact | loc: l }}</th>
                  <th scope="col">{{ t.reason | loc: l }}</th>
                </tr>
              </thead>
              <tbody>
                @for (c of d.changes; track $index) {
                  <tr>
                    <td class="whitespace-nowrap font-mono">{{ c.kind }}{{ c.keyword ? ' · ' + c.keyword : '' }}</td>
                    <td class="font-mono">{{ c.pointer }}</td>
                    <td class="whitespace-nowrap">
                      {{ (c.breaking ? t.breaking : t.nonBreaking) | loc: l }}
                      @if (c.declared) {
                        <span class="block text-xs text-base-content/70">{{ t.declared | loc: l }}</span>
                      }
                    </td>
                    <td>{{ c.reason }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="space-y-2">
            <p class="text-sm text-base-content/70">{{ t.migrateHelp | loc: l }}</p>
            <button type="button" class="btn btn-sm btn-primary" (click)="migrate()">{{ t.migrate | loc: l }}</button>
          </div>

          @if (migration(); as m) {
            @let r = m.result.report;
            <div class="space-y-2 text-sm" aria-live="polite">
              <p class="text-base-content/70">{{ (m.fromSession ? t.sourceSession : t.sourceSample) | loc: l }}</p>
              <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt class="font-medium">{{ t.renamed | loc: l }}</dt>
                <dd class="font-mono">
                  @for (x of r.renamed; track $index) {
                    <span class="block">{{ x.from }} → {{ x.to }}</span>
                  } @empty {
                    {{ t.none | loc: l }}
                  }
                </dd>
                <dt class="font-medium">{{ t.added | loc: l }}</dt>
                <dd class="font-mono">{{ r.added.length ? r.added.join(', ') : (t.none | loc: l) }}</dd>
                <dt class="font-medium">{{ t.removed | loc: l }}</dt>
                <dd class="font-mono">{{ r.removed.length ? r.removed.join(', ') : (t.none | loc: l) }}</dd>
                <dt class="font-medium">{{ t.converted | loc: l }}</dt>
                <dd class="font-mono">
                  @for (x of r.converted; track $index) {
                    <span class="block">{{ x.pointer }}: {{ x.from }} → {{ x.to }}{{ x.lossy ? ' (lossy)' : '' }}</span>
                  } @empty {
                    {{ t.none | loc: l }}
                  }
                </dd>
                <dt class="font-medium">{{ t.loss | loc: l }}</dt>
                <dd>
                  @for (x of r.potentialDataLoss; track $index) {
                    <span class="block"
                      ><span class="font-mono">{{ x.pointer }}</span> — {{ x.reason }}</span
                    >
                  } @empty {
                    {{ t.none | loc: l }}
                  }
                </dd>
                <dt class="font-medium">{{ t.manual | loc: l }}</dt>
                <dd>
                  @for (x of r.manualDecisions; track $index) {
                    <span class="block"
                      ><span class="font-mono">{{ x.pointer }}</span> — {{ x.reason }}</span
                    >
                  } @empty {
                    {{ t.none | loc: l }}
                  }
                </dd>
                <dt class="font-medium">{{ t.validation | loc: l }}</dt>
                <dd>
                  @for (x of r.validation; track $index) {
                    <span class="block"
                      ><span class="font-mono">{{ x.pointer }} · {{ x.keyword }}</span> — {{ x.message }}</span
                    >
                  } @empty {
                    {{ t.none | loc: l }}
                  }
                </dd>
              </dl>
              <button type="button" class="btn btn-sm" (click)="loadMigrated()">{{ t.load | loc: l }}</button>
              @if (migratedLoaded()) {
                <p class="text-success">{{ t.loaded | loc: l }}</p>
              }
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class FormspecLabDemoComponent {
  private readonly document = inject(DOCUMENT);
  private readonly config = inject(FORMSPEC_CONFIG);
  protected readonly lang = inject(DocsLocaleService).locale;
  protected readonly t = T;
  protected readonly scenarios = SCENARIOS;
  protected readonly page = pageById('formspec-lab');

  protected readonly scenario = signal<ScenarioId>('contact');
  protected readonly view = signal<'form' | 'wizard'>('form');
  protected readonly freeNavigation = signal(false);
  protected readonly state = signal<LabState | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly lastWrite = signal<LastWrite | null>(null);
  protected readonly submitMessage = signal('');
  protected readonly diff = signal<ContractDiff | null>(null);
  protected readonly migration = signal<Migration | null>(null);
  protected readonly migratedLoaded = signal(false);

  protected readonly scenarioNote = computed(() => SCENARIOS.find((s) => s.id === this.scenario())?.note ?? '');
  protected readonly wizardOptions = computed<WalkOptions>(() => ({ navigation: this.freeNavigation() ? 'free' : 'guided' }));

  private readonly fetched = new Map<ScenarioId, Promise<Fetched>>();
  /** Data of scenarios you left, restored when you come back (and the v1 source for the migration). */
  private readonly saved = new Map<ScenarioId, JsonValue | undefined>();
  /** Scenarios whose session was edited (their saved data is the migration source for v1). */
  private readonly edited = new Set<ScenarioId>();
  private openToken = 0;

  constructor() {
    const title = inject(Title);
    if (this.page) title.setTitle(`${localize(this.page.title, this.lang())} · ${PRODUCT_BRANDS.formspec}`);
    inject(DestroyRef).onDestroy(() => {
      this.openToken++;
      const s = this.state();
      if (s) this.close(s);
    });
    void this.open('contact');
  }

  protected select(id: ScenarioId): void {
    if (id === this.scenario()) return;
    this.scenario.set(id);
    void this.open(id);
  }

  protected toggleFree(event: Event): void {
    this.freeNavigation.set((event.target as HTMLInputElement).checked);
  }

  protected onSubmitted(event: FormspecSubmitEvent): void {
    const l = this.lang();
    this.submitMessage.set(
      event.valid
        ? localize(T.submitValid, l)
        : `${localize(T.submitInvalid, l)} ${event.issues.length}: ${event.issues
            .slice(0, 3)
            .map((i) => i.pointer || '/')
            .join(', ')}${event.issues.length > 3 ? '…' : ''}`,
    );
  }

  protected reset(): void {
    this.state()?.ref.session.reset();
    this.submitMessage.set('');
  }

  protected migrate(): void {
    const s = this.state();
    if (!s) return;
    const fromSession = this.edited.has('inspection.v1');
    const source = fromSession ? (this.saved.get('inspection.v1') ?? {}) : SAMPLE_V1_DATA;
    try {
      const result = migrateData(source, s.manifest.migratesFrom?.operations ?? [], { to: s.plan });
      this.migration.set({ fromSession, result });
      this.migratedLoaded.set(false);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  protected loadMigrated(): void {
    const s = this.state();
    const m = this.migration();
    if (!s || !m) return;
    s.ref.session.reset(m.result.data ?? undefined);
    this.migratedLoaded.set(true);
  }

  private fetchContract(id: ScenarioId): Promise<Fetched> {
    let pending = this.fetched.get(id);
    if (!pending) {
      const file = SCENARIOS.find((s) => s.id === id)!.file;
      const url = new URL(`formspec-examples/${file}`, this.document.baseURI).href;
      const start = performance.now();
      pending = fetch(url).then(async (res) => {
        if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
        const text = await res.text();
        return { manifest: asManifest(JSON.parse(text), file), bytes: text.length, fetchMs: performance.now() - start };
      });
      pending.catch(() => this.fetched.delete(id));
      this.fetched.set(id, pending);
    }
    return pending;
  }

  private async open(id: ScenarioId): Promise<void> {
    const token = ++this.openToken;
    this.loading.set(true);
    this.error.set(null);
    try {
      const { manifest, bytes, fetchMs } = await this.fetchContract(id);
      const t0 = performance.now();
      const plan = compileForm({ schema: manifest.schema, uiSchema: manifest.uiSchema });
      const compileMs = performance.now() - t0;
      if (hasErrors(plan.diagnostics)) {
        throw new Error(plan.diagnostics.find((d) => d.severity === 'error')?.message ?? 'Contract has errors');
      }
      const previous = this.state();
      const data = this.saved.get(id);
      const t1 = performance.now();
      const session = await createFormSession(plan, { data, engine: 'auto' });
      const openMs = performance.now() - t1;
      const diff = id === 'inspection.v2' ? diffContracts((await this.fetchContract('inspection.v1')).manifest, manifest) : null;
      if (token !== this.openToken) {
        session.dispose();
        return;
      }
      const ref = new TimedSessionRef(session, createWidgetRegistry(this.config.registrations), (time, what) =>
        this.lastWrite.set({ ms: time, what }),
      );
      if (previous) {
        this.saved.set(previous.scenario, previous.ref.session.data);
        if (previous.ref.session.dirty) this.edited.add(previous.scenario);
      }
      this.state.set({ scenario: id, manifest, bytes, fetchMs, compileMs, openMs, plan, ref });
      this.lastWrite.set(null);
      this.submitMessage.set('');
      this.diff.set(diff);
      this.migration.set(null);
      this.migratedLoaded.set(false);
      // Let the views detach from the previous session before it is disposed.
      if (previous) setTimeout(() => this.close(previous));
    } catch (e) {
      if (token === this.openToken) this.error.set(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (token === this.openToken) this.loading.set(false);
    }
  }

  private close(s: LabState): void {
    s.ref.destroy();
    s.ref.session.dispose();
  }
}
