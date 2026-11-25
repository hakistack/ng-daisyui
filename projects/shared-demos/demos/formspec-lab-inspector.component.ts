import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { createFormSession, FormspecError, type DerivationKind, type OutputOptions } from '@hakistack/formspec';
import type { DocsLocale } from '@shared-demos/platform/catalog/catalog.types';
import { LocalizePipe } from '@shared-demos/platform/i18n/docs-locale.service';

import { computedRows, derivationRows, ms, pretty, type LabState, type LastWrite } from './formspec-lab.helpers';

type TabId = 'schema' | 'ui' | 'data' | 'output' | 'issues' | 'computed' | 'graph' | 'engine' | 'performance';
type EmptyPolicy = NonNullable<OutputOptions['empty']>;

const TABS: readonly { id: TabId; label: { en: string; es: string } }[] = [
  { id: 'schema', label: { en: 'Schema', es: 'Esquema' } },
  { id: 'ui', label: { en: 'UI schema', es: 'UI schema' } },
  { id: 'data', label: { en: 'Canonical data', es: 'Datos canónicos' } },
  { id: 'output', label: { en: 'Output', es: 'Salida' } },
  { id: 'issues', label: { en: 'Validation', es: 'Validación' } },
  { id: 'computed', label: { en: 'Computed', es: 'Calculados' } },
  { id: 'graph', label: { en: 'Dependencies', es: 'Dependencias' } },
  { id: 'engine', label: { en: 'Engine', es: 'Motor' } },
  { id: 'performance', label: { en: 'Performance', es: 'Rendimiento' } },
];

const GRAPH_LIMIT = 300;

const T = {
  inspector: { en: 'Inspector', es: 'Inspector' },
  empty: { en: 'Empty locations', es: 'Ubicaciones vacías' },
  emptyHelp: {
    en: 'omit leaves them out, null writes null where the schema allows it, schema builds the complete shape. Canonical data never changes.',
    es: 'omit las deja fuera, null escribe null donde el esquema lo permite, schema construye la forma completa. Los datos canónicos nunca cambian.',
  },
  valid: { en: 'Valid: no issues.', es: 'Válido: sin errores.' },
  issues: { en: 'issue(s)', es: 'error(es)' },
  pointer: { en: 'Pointer', es: 'Puntero' },
  keyword: { en: 'Keyword', es: 'Palabra clave' },
  message: { en: 'Message', es: 'Mensaje' },
  templateHeader: { en: 'Template', es: 'Plantilla' },
  value: { en: 'Current value', es: 'Valor actual' },
  computedHelp: {
    en: 'Every plan node with x-computed, expanded to its current instances (array rows). These locations are read-only: writes are rejected with COMPUTED_FIELD.',
    es: 'Cada nodo del plan con x-computed, expandido a sus instancias actuales (filas de arrays). Son de solo lectura: las escrituras se rechazan con COMPUTED_FIELD.',
  },
  kind: { en: 'Kind', es: 'Tipo' },
  allKinds: { en: 'All kinds', es: 'Todos los tipos' },
  filter: { en: 'Filter by pointer', es: 'Filtrar por puntero' },
  owner: { en: 'Owner', es: 'Dueño' },
  reads: { en: 'Reads', es: 'Lee' },
  rank: { en: 'Rank', es: 'Rango' },
  broken: { en: 'broken', es: 'rota' },
  graphHelp: {
    en: 'Each derivation (computed value, data rule, UI rule condition, conditional requirement) with the template location that owns it and the locations it depends on. Computed values are ranked topologically; the rest are sinks.',
    es: 'Cada derivación (valor calculado, regla de datos, condición de regla de UI, requisito condicional) con la ubicación plantilla que la posee y las ubicaciones de las que depende. Los valores calculados se ordenan topológicamente; el resto son sumideros.',
  },
  showing: { en: 'Showing', es: 'Mostrando' },
  of: { en: 'of', es: 'de' },
  narrow: { en: 'filter to narrow the list.', es: 'filtra para acotar la lista.' },
  mode: { en: 'Mode', es: 'Modo' },
  requested: { en: 'Requested', es: 'Solicitado' },
  reason: { en: 'Reason', es: 'Motivo' },
  engineHelp: {
    en: "The engine is chosen once, when the session opens, and never changes. This lab opens with engine: 'auto'; no WASM kernel is shipped, so auto runs TypeScript and says why.",
    es: "El motor se elige una sola vez, al abrir la sesión, y nunca cambia. Este laboratorio abre con engine: 'auto'; no se distribuye un kernel WASM, así que auto ejecuta TypeScript y explica por qué.",
  },
  tryWasm: { en: "Open a session with engine: 'wasm'", es: "Abrir una sesión con engine: 'wasm'" },
  contract: { en: 'Contract', es: 'Contrato' },
  size: { en: 'Contract size', es: 'Tamaño del contrato' },
  fetch: { en: 'Fetch (HTTP)', es: 'Descarga (HTTP)' },
  compile: { en: 'compileForm', es: 'compileForm' },
  open: { en: 'createFormSession', es: 'createFormSession' },
  nodes: { en: 'Plan nodes', es: 'Nodos del plan' },
  derivations: { en: 'Derivations', es: 'Derivaciones' },
  lastWrite: { en: 'Last write', es: 'Última escritura' },
  noWrite: { en: 'Edit a field to time a write.', es: 'Edita un campo para medir una escritura.' },
  perfHelp: {
    en: 'Measured in this browser with performance.now(). A write includes validation of the write, propagation through the dependency graph and the change notification; rendering is not included.',
    es: 'Medido en este navegador con performance.now(). Una escritura incluye su validación, la propagación por el grafo de dependencias y la notificación del cambio; el renderizado no está incluido.',
  },
};

/** Inspector of the Formspec Lab: read-only views of the open plan and session. */
@Component({
  selector: 'app-formspec-lab-inspector',
  imports: [LocalizePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    @let s = state();
    @let l = lang();
    <section class="rounded-box border border-base-300 bg-base-100" aria-labelledby="fs-lab-inspector-title">
      <h2 id="fs-lab-inspector-title" class="px-4 pt-3 text-base font-semibold">{{ t.inspector | loc: l }}</h2>
      <div class="flex flex-wrap gap-1 border-b border-base-300 px-3 py-2" role="tablist" [attr.aria-label]="t.inspector | loc: l">
        @for (tab of tabs; track tab.id) {
          <button
            type="button"
            role="tab"
            class="btn btn-xs"
            [class]="{ 'btn-primary': tab.id === active(), 'btn-ghost': tab.id !== active() }"
            [id]="'fs-lab-tab-' + tab.id"
            [attr.aria-selected]="tab.id === active()"
            [attr.aria-controls]="tab.id === active() ? 'fs-lab-panel' : null"
            [tabIndex]="tab.id === active() ? 0 : -1"
            (click)="active.set(tab.id)"
            (keydown)="onTabKey($event)"
          >
            {{ tab.label | loc: l }}
            @if (tab.id === 'issues' && issueCount()) {
              <span class="badge badge-xs border-error/30 bg-error/10 text-error">{{ issueCount() }}</span>
            }
          </button>
        }
      </div>

      <div class="p-4" role="tabpanel" id="fs-lab-panel" [attr.aria-labelledby]="'fs-lab-tab-' + active()">
        @switch (active()) {
          @case ('schema') {
            <pre class="fs-lab-pre" tabindex="0" [attr.aria-label]="tabLabel('schema')">{{ schemaJson() }}</pre>
          }
          @case ('ui') {
            <pre class="fs-lab-pre" tabindex="0" [attr.aria-label]="tabLabel('ui')">{{ uiJson() }}</pre>
          }
          @case ('data') {
            <pre class="fs-lab-pre" tabindex="0" [attr.aria-label]="tabLabel('data')">{{ dataJson() }}</pre>
          }
          @case ('output') {
            <div class="mb-3 flex flex-wrap items-end gap-3">
              <label class="flex flex-col gap-1 text-sm">
                <span class="font-medium">{{ t.empty | loc: l }}</span>
                <select class="select select-sm w-40" [value]="empty()" (change)="onEmpty($event)">
                  <option value="omit">omit</option>
                  <option value="null">null</option>
                  <option value="schema">schema</option>
                </select>
              </label>
              <p class="max-w-md text-xs text-base-content/70">{{ t.emptyHelp | loc: l }}</p>
            </div>
            <pre class="fs-lab-pre" tabindex="0" [attr.aria-label]="tabLabel('output')">{{ outputJson() }}</pre>
          }
          @case ('issues') {
            @let issues = s.ref.validation().issues;
            @if (!issues.length) {
              <p class="text-sm text-success">{{ t.valid | loc: l }}</p>
            } @else {
              <p class="mb-2 text-sm">{{ issues.length }} {{ t.issues | loc: l }}</p>
              <div class="fs-lab-scroll" tabindex="0" role="region" [attr.aria-label]="tabLabel('issues')">
                <table class="table table-xs">
                  <thead>
                    <tr>
                      <th scope="col">{{ t.pointer | loc: l }}</th>
                      <th scope="col">{{ t.keyword | loc: l }}</th>
                      <th scope="col">{{ t.message | loc: l }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (issue of issues; track $index) {
                      <tr>
                        <td class="font-mono">{{ issue.pointer || '/' }}</td>
                        <td class="font-mono">{{ issue.ruleId ? 'x-rules · ' + issue.ruleId : issue.keyword }}</td>
                        <td>{{ issue.message }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          }
          @case ('computed') {
            <p class="mb-2 text-xs text-base-content/70">{{ t.computedHelp | loc: l }}</p>
            <div class="fs-lab-scroll" tabindex="0" role="region" [attr.aria-label]="tabLabel('computed')">
              <table class="table table-xs">
                <thead>
                  <tr>
                    <th scope="col">{{ t.pointer | loc: l }}</th>
                    <th scope="col">{{ t.value | loc: l }}</th>
                    <th scope="col">{{ t.templateHeader | loc: l }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of computedValues(); track row.pointer) {
                    <tr>
                      <td class="font-mono">{{ row.pointer }}</td>
                      <td class="font-mono">{{ row.value }}</td>
                      <td class="font-mono text-base-content/70">{{ row.templatePointer }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @case ('graph') {
            <p class="mb-2 text-xs text-base-content/70">{{ t.graphHelp | loc: l }}</p>
            <div class="mb-3 flex flex-wrap items-end gap-3">
              <label class="flex flex-col gap-1 text-sm">
                <span class="font-medium">{{ t.kind | loc: l }}</span>
                <select class="select select-sm w-44" [value]="kind()" (change)="onKind($event)">
                  <option value="">{{ t.allKinds | loc: l }}</option>
                  @for (k of kinds; track k) {
                    <option [value]="k">{{ k }}</option>
                  }
                </select>
              </label>
              <label class="flex flex-col gap-1 text-sm">
                <span class="font-medium">{{ t.filter | loc: l }}</span>
                <input class="input input-sm w-56" type="search" [value]="graphQuery()" (input)="onGraphQuery($event)" />
              </label>
            </div>
            @let g = graph();
            @if (g.total > g.rows.length) {
              <p class="mb-2 text-xs text-base-content/70" aria-live="polite">
                {{ t.showing | loc: l }} {{ g.rows.length }} {{ t.of | loc: l }} {{ g.total }} — {{ t.narrow | loc: l }}
              </p>
            }
            <div class="fs-lab-scroll" tabindex="0" role="region" [attr.aria-label]="tabLabel('graph')">
              <table class="table table-xs">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{{ t.kind | loc: l }}</th>
                    <th scope="col">{{ t.owner | loc: l }}</th>
                    <th scope="col">{{ t.reads | loc: l }}</th>
                    <th scope="col">{{ t.rank | loc: l }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of g.rows; track row.id) {
                    <tr>
                      <td>{{ row.id }}</td>
                      <td class="whitespace-nowrap">
                        {{ row.kind }}
                        @if (row.broken) {
                          <span class="badge badge-xs border-error/30 bg-error/10 text-error">{{ t.broken | loc: l }}</span>
                        }
                      </td>
                      <td class="font-mono">{{ row.owner }}</td>
                      <td class="font-mono">
                        @for (dep of row.deps; track dep) {
                          <span class="block">→ {{ dep }}</span>
                        }
                      </td>
                      <td>{{ row.rank }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @case ('engine') {
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt class="font-medium">{{ t.mode | loc: l }}</dt>
              <dd class="font-mono">{{ s.ref.session.engine.mode }}</dd>
              <dt class="font-medium">{{ t.requested | loc: l }}</dt>
              <dd class="font-mono">{{ s.ref.session.engine.requested }}</dd>
              <dt class="font-medium">{{ t.reason | loc: l }}</dt>
              <dd>{{ s.ref.session.engine.reason }}</dd>
            </dl>
            <p class="mt-3 text-xs text-base-content/70">{{ t.engineHelp | loc: l }}</p>
            <button type="button" class="btn btn-sm mt-3" (click)="tryWasm()">{{ t.tryWasm | loc: l }}</button>
            <p class="mt-2 font-mono text-sm" aria-live="polite">{{ wasmResult() }}</p>
          }
          @case ('performance') {
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt class="font-medium">{{ t.contract | loc: l }}</dt>
              <dd class="font-mono">{{ s.manifest.id }}&#64;{{ s.manifest.version }}</dd>
              <dt class="font-medium">{{ t.size | loc: l }}</dt>
              <dd>{{ kb(s.bytes) }}</dd>
              <dt class="font-medium">{{ t.fetch | loc: l }}</dt>
              <dd>{{ ms(s.fetchMs) }}</dd>
              <dt class="font-medium font-mono">{{ t.compile | loc: l }}</dt>
              <dd>{{ ms(s.compileMs) }}</dd>
              <dt class="font-medium font-mono">{{ t.open | loc: l }}</dt>
              <dd>{{ ms(s.openMs) }}</dd>
              <dt class="font-medium">{{ t.nodes | loc: l }}</dt>
              <dd>{{ s.plan.nodes.length }}</dd>
              <dt class="font-medium">{{ t.derivations | loc: l }}</dt>
              <dd>{{ s.plan.derivations.length }}</dd>
              <dt class="font-medium">{{ t.lastWrite | loc: l }}</dt>
              <dd aria-live="polite">
                @if (lastWrite(); as w) {
                  {{ ms(w.ms) }} <span class="font-mono text-xs text-base-content/70">({{ w.what }})</span>
                } @else {
                  {{ t.noWrite | loc: l }}
                }
              </dd>
            </dl>
            <p class="mt-3 text-xs text-base-content/70">{{ t.perfHelp | loc: l }}</p>
          }
        }
      </div>
    </section>
  `,
  styles: `
    .fs-lab-pre {
      max-height: 32rem;
      overflow: auto;
      border-radius: var(--radius-box, 0.5rem);
      background: var(--color-base-200);
      padding: 0.75rem;
      font-size: 0.75rem;
      line-height: 1.5;
      white-space: pre;
    }
    .fs-lab-scroll {
      max-height: 32rem;
      overflow: auto;
    }
    .fs-lab-pre:focus-visible,
    .fs-lab-scroll:focus-visible {
      outline: 2px solid var(--color-primary);
      outline-offset: 2px;
    }
  `,
})
export class FormspecLabInspectorComponent {
  readonly state = input.required<LabState>();
  readonly lastWrite = input<LastWrite | null>(null);
  readonly lang = input<DocsLocale>('en');

  protected readonly t = T;
  protected readonly tabs = TABS;
  protected readonly kinds: readonly DerivationKind[] = ['computed', 'assert', 'ui-expr', 'ui-schema', 'required'];
  protected readonly ms = ms;
  protected readonly active = signal<TabId>('data');
  protected readonly empty = signal<EmptyPolicy>('omit');
  protected readonly kind = signal<DerivationKind | ''>('');
  protected readonly graphQuery = signal('');
  protected readonly wasmResult = signal('');

  protected readonly issueCount = computed(() => this.state().ref.validation().issues.length);
  protected readonly schemaJson = computed(() => pretty(this.state().manifest.schema));
  protected readonly uiJson = computed(() => {
    const s = this.state();
    return pretty(s.manifest.uiSchema ?? s.plan.uiSchema);
  });
  protected readonly dataJson = computed(() => pretty(this.state().ref.data()));
  protected readonly outputJson = computed(() => {
    const ref = this.state().ref;
    ref.version();
    return pretty(ref.output({ empty: this.empty() }));
  });
  protected readonly computedValues = computed(() => {
    const ref = this.state().ref;
    ref.version();
    return computedRows(ref.session);
  });
  private readonly allDerivations = computed(() => derivationRows(this.state().plan));
  protected readonly graph = computed(() => {
    const kind = this.kind();
    const q = this.graphQuery().trim().toLowerCase();
    const matches = this.allDerivations().filter(
      (r) => (!kind || r.kind === kind) && (!q || r.owner.toLowerCase().includes(q) || r.deps.some((d) => d.toLowerCase().includes(q))),
    );
    return { total: matches.length, rows: matches.slice(0, GRAPH_LIMIT) };
  });

  protected tabLabel(id: TabId): string {
    const tab = TABS.find((x) => x.id === id);
    return tab ? tab.label[this.lang()] : id;
  }

  protected kb(bytes: number): string {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  /** Arrow keys / Home / End move between tabs (WAI-ARIA tabs pattern, automatic activation). */
  protected onTabKey(event: KeyboardEvent): void {
    const index = TABS.findIndex((x) => x.id === this.active());
    const last = TABS.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % TABS.length
        : event.key === 'ArrowLeft'
          ? (index + last) % TABS.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const id = TABS[next].id;
    this.active.set(id);
    const button = (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(`#fs-lab-tab-${id}`);
    button?.focus();
  }

  protected onEmpty(event: Event): void {
    this.empty.set((event.target as HTMLSelectElement).value as EmptyPolicy);
  }

  protected onKind(event: Event): void {
    this.kind.set((event.target as HTMLSelectElement).value as DerivationKind | '');
  }

  protected onGraphQuery(event: Event): void {
    this.graphQuery.set((event.target as HTMLInputElement).value);
  }

  protected async tryWasm(): Promise<void> {
    try {
      const session = await createFormSession(this.state().plan, { engine: 'wasm' });
      this.wasmResult.set(`${session.engine.mode}: ${session.engine.reason}`);
      session.dispose();
    } catch (e) {
      this.wasmResult.set(e instanceof FormspecError ? `${e.code}: ${e.message}` : String(e));
    }
  }
}
