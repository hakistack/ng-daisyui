import { ChangeDetectionStrategy, Component, computed, effect, forwardRef, inject, input, output, signal, untracked } from '@angular/core';
import {
  createBuilder,
  createFormSessionSync,
  createWidgetRegistry,
  DEFAULT_PALETTE,
  DEFAULT_WIDGETS,
  findUiElement,
  formatPointer,
  uiEntries,
  type Builder,
  type BuilderDocument,
  type BuilderDocumentInput,
  type Command,
  type Diagnostic,
  type Expr,
  type JsonValue,
  type PaletteItem,
  type RuleEffect,
  type UiEntry,
  type UiRule,
} from '@hakistack/formspec';
import { FORMSPEC_CONFIG, FormspecSessionRef, FsFormComponent, FsWizardComponent } from '@hakistack/formspec-angular';

import { FsExpressionEditorComponent } from './expression-editor.component';

const CONTAINERS = new Set(['VerticalLayout', 'HorizontalLayout', 'Group', 'Category', 'Categorization']);
const TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
const FORMATS = ['', 'email', 'date', 'date-time', 'time', 'uri', 'uuid'];
const EFFECTS: RuleEffect[] = ['SHOW', 'HIDE', 'ENABLE', 'DISABLE', 'READONLY'];
const OPERATORS = ['==', '!=', '>', '>=', '<', '<=', 'in', 'contains'];

type View = 'design' | 'code' | 'form' | 'wizard';

interface CanvasNode {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly detail: string;
  readonly container: boolean;
  readonly children: readonly CanvasNode[];
  readonly index: number;
  readonly siblings: number;
  readonly parentId?: string;
}

function labelOf(e: UiEntry, builder: Builder): { label: string; detail: string } {
  const el = e.element as { label?: unknown; scope?: unknown; text?: unknown; options?: { widget?: unknown } };
  if (e.type === 'Control') {
    const pointer = e.target ? formatPointer(e.target) : String(el.scope);
    const node = e.target ? builder.plan.byPointer.get(pointer) : undefined;
    const title = node !== undefined ? builder.plan.nodes[node].title : undefined;
    const label = typeof el.label === 'string' ? el.label : (title ?? pointer);
    const types = node !== undefined ? builder.plan.nodes[node].types.join('|') : '?';
    return { label, detail: `${pointer} · ${typeof el.options?.widget === 'string' ? el.options.widget : types}` };
  }
  if (e.type === 'Label') return { label: String(el.text ?? ''), detail: 'Label' };
  return { label: typeof el.label === 'string' ? el.label : (e.type ?? ''), detail: e.type ?? '' };
}

/** One canvas element; containers render their children and accept drops. */
@Component({
  selector: 'fs-builder-node',
  imports: [forwardRef(() => FsBuilderNodeComponent)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let n = node();
    <div
      class="fs-builder-node"
      [class.fs-builder-selected]="n.id === host().selected()"
      [class.fs-builder-container]="n.container"
      [attr.data-type]="n.type"
      draggable="true"
      (dragstart)="onDragStart($event)"
    >
      <div class="fs-builder-node-head">
        <button type="button" class="fs-builder-select" [attr.aria-pressed]="n.id === host().selected()" (click)="host().select(n.id)">
          <span class="fs-builder-label">{{ n.label }}</span>
          <span class="fs-builder-detail">{{ n.detail }}</span>
        </button>
        @if (n.id === host().selected() && n.parentId) {
          <span class="fs-builder-node-actions">
            <button type="button" [disabled]="n.index === 0" [attr.aria-label]="'Move ' + n.label + ' up'" (click)="host().move(n, -1)">
              ↑
            </button>
            <button
              type="button"
              [disabled]="n.index >= n.siblings - 1"
              [attr.aria-label]="'Move ' + n.label + ' down'"
              (click)="host().move(n, 1)"
            >
              ↓
            </button>
            <button type="button" [attr.aria-label]="'Delete ' + n.label" (click)="host().remove(n)">✕</button>
          </span>
        }
      </div>
      @if (n.container) {
        <div class="fs-builder-children" (dragover)="onDragOver($event)" (drop)="onDrop($event, n.children.length)">
          @for (child of n.children; track child.id) {
            <fs-builder-node [node]="child" [host]="host()" />
          } @empty {
            <p class="fs-builder-empty">Drop fields here, or select this container and pick from the palette.</p>
          }
        </div>
      }
    </div>
  `,
})
export class FsBuilderNodeComponent {
  readonly node = input.required<CanvasNode>();
  readonly host = input.required<FsBuilderComponent>();

  protected onDragStart(event: DragEvent): void {
    event.stopPropagation();
    event.dataTransfer?.setData('application/x-fs-element', this.node().id);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  protected onDrop(event: DragEvent, index: number): void {
    event.preventDefault();
    event.stopPropagation();
    const data = event.dataTransfer;
    if (!data) return;
    const element = data.getData('application/x-fs-element');
    const palette = data.getData('application/x-fs-palette');
    if (element && element !== this.node().id) this.host().moveInto(element, this.node().id, index);
    else if (palette) this.host().addFromPalette(palette, this.node().id);
  }
}

/**
 * Visual form builder over the framework-agnostic builder core: palette, canvas (drag & drop and keyboard), inspector,
 * code mode on the same document, live preview (form and wizard) of the compiled contract, undo / redo.
 */
@Component({
  selector: 'fs-builder',
  imports: [FsBuilderNodeComponent, FsFormComponent, FsWizardComponent, FsExpressionEditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    .fs-builder-grid {
      display: grid;
      grid-template-columns: minmax(10rem, 14rem) minmax(0, 1fr) minmax(14rem, 22rem);
      gap: 1rem;
    }
    @media (max-width: 900px) {
      .fs-builder-grid {
        grid-template-columns: 1fr;
      }
    }
    .fs-builder-children {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0 0.25rem 0.75rem;
      min-height: 2rem;
    }
    .fs-builder-node {
      border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      border-radius: 0.5rem;
      padding: 0.5rem;
    }
    .fs-builder-selected {
      outline: 2px solid color-mix(in srgb, currentColor 60%, transparent);
    }
    .fs-builder-node-head {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      justify-content: space-between;
    }
    .fs-builder-select {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      background: none;
      border: 0;
      text-align: left;
      cursor: pointer;
      color: inherit;
      flex: 1;
    }
    .fs-builder-detail {
      font-size: 0.75rem;
      opacity: 0.75;
    }
    .fs-builder-empty {
      font-size: 0.8rem;
      opacity: 0.7;
      margin: 0;
    }
    .fs-builder-panel {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .fs-builder-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      margin-bottom: 1rem;
    }
    .fs-builder-code {
      width: 100%;
      min-height: 24rem;
      font-family: ui-monospace, monospace;
      font-size: 0.8rem;
    }
    .fs-builder-row {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
  `,
  template: `
    @let k = config.classes;
    <div class="fs-builder-toolbar" role="toolbar" aria-label="Builder">
      <button type="button" [class]="k.button" [disabled]="!canUndo()" (click)="undo()">Undo</button>
      <button type="button" [class]="k.button" [disabled]="!canRedo()" (click)="redo()">Redo</button>
      <span role="group" aria-label="View">
        @for (v of views; track v.id) {
          <button
            type="button"
            [class]="view() === v.id ? k.buttonPrimary : k.button"
            [attr.aria-pressed]="view() === v.id"
            (click)="setView(v.id)"
          >
            {{ v.label }}
          </button>
        }
      </span>
      <span class="fs-builder-status" aria-live="polite">{{ errorCount() }} error(s) · {{ warningCount() }} warning(s)</span>
      <button type="button" [class]="k.button" (click)="exported.emit(serialized())">Export</button>
      <button type="button" [class]="k.buttonPrimary" [disabled]="errorCount() > 0" (click)="published.emit(doc())">Publish</button>
    </div>
    @if (message()) {
      <p [class]="k.error" role="alert">{{ message() }}</p>
    }
    @switch (view()) {
      @case ('code') {
        <label class="fs-builder-row">
          <span [class]="k.label">Contract JSON (schema, uiSchema, manifest)</span>
          <textarea class="fs-builder-code" [value]="serialized()" (input)="codeDraft.set($any($event.target).value)"></textarea>
        </label>
        <button type="button" [class]="k.buttonPrimary" (click)="applyCode()">Apply</button>
      }
      @case ('form') {
        @if (preview(); as ref) {
          <fs-form [ref]="ref" />
        } @else {
          <p>Fix the errors to preview the form.</p>
        }
      }
      @case ('wizard') {
        @if (preview(); as ref) {
          <fs-wizard [ref]="ref" [options]="{ navigation: 'free' }" />
        } @else {
          <p>Fix the errors to preview the form.</p>
        }
      }
      @default {
        <div class="fs-builder-grid">
          <section class="fs-builder-panel" aria-label="Palette">
            @for (group of paletteGroups; track group.name) {
              <h3>{{ group.name }}</h3>
              @for (item of group.items; track item.id) {
                <button
                  type="button"
                  [class]="k.button"
                  draggable="true"
                  (dragstart)="onPaletteDrag($event, item)"
                  (click)="addFromPalette(item.id)"
                >
                  {{ item.label }}
                </button>
              }
            }
          </section>
          <section class="fs-builder-panel" aria-label="Canvas">
            <fs-builder-node [node]="canvas()" [host]="this" />
          </section>
          <section class="fs-builder-panel" aria-label="Inspector">
            @if (selection(); as sel) {
              <h3>{{ sel.type }}</h3>
              @if (sel.pointer !== null) {
                <label class="fs-builder-row"
                  ><span [class]="k.label">Key</span>
                  <input [class]="k.input" [value]="sel.key" (change)="rename($any($event.target).value)"
                /></label>
                <label class="fs-builder-row"
                  ><span [class]="k.label">Title</span>
                  <input
                    [class]="k.input"
                    [value]="sel.schema['title'] ?? ''"
                    (change)="keyword('title', $any($event.target).value || undefined)"
                /></label>
                <label class="fs-builder-row"
                  ><span [class]="k.label">Type</span>
                  <select [class]="k.select" (change)="keyword('type', $any($event.target).value)">
                    @for (t of types; track t) {
                      <option [value]="t" [selected]="sel.schema['type'] === t">{{ t }}</option>
                    }
                  </select></label
                >
                <label [class]="k.label"
                  ><input
                    type="checkbox"
                    [class]="k.checkbox"
                    [checked]="sel.required"
                    (change)="setRequired($any($event.target).checked)"
                  />
                  Required</label
                >
                <label class="fs-builder-row"
                  ><span [class]="k.label">Description</span>
                  <input
                    [class]="k.input"
                    [value]="sel.schema['description'] ?? ''"
                    (change)="keyword('description', $any($event.target).value || undefined)"
                /></label>
                @if (sel.schema['type'] === 'string') {
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Format</span>
                    <select [class]="k.select" (change)="keyword('format', $any($event.target).value || undefined)">
                      @for (f of formats; track f) {
                        <option [value]="f" [selected]="(sel.schema['format'] ?? '') === f">{{ f || '—' }}</option>
                      }
                    </select></label
                  >
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Min length</span>
                    <input
                      type="number"
                      [class]="k.input"
                      [value]="sel.schema['minLength'] ?? ''"
                      (change)="numberKeyword('minLength', $any($event.target).value)"
                  /></label>
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Max length</span>
                    <input
                      type="number"
                      [class]="k.input"
                      [value]="sel.schema['maxLength'] ?? ''"
                      (change)="numberKeyword('maxLength', $any($event.target).value)"
                  /></label>
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Options (comma separated)</span>
                    <input [class]="k.input" [value]="enumText(sel.schema['enum'])" (change)="setEnum($any($event.target).value)"
                  /></label>
                }
                @if (sel.schema['type'] === 'number' || sel.schema['type'] === 'integer') {
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Minimum</span>
                    <input
                      type="number"
                      [class]="k.input"
                      [value]="sel.schema['minimum'] ?? ''"
                      (change)="numberKeyword('minimum', $any($event.target).value)"
                  /></label>
                  <label class="fs-builder-row"
                    ><span [class]="k.label">Maximum</span>
                    <input
                      type="number"
                      [class]="k.input"
                      [value]="sel.schema['maximum'] ?? ''"
                      (change)="numberKeyword('maximum', $any($event.target).value)"
                  /></label>
                }
                <div class="fs-builder-row">
                  <span [class]="k.label">Computed value</span>
                  @if (sel.schema['x-computed'] === undefined) {
                    <button type="button" [class]="k.button" (click)="makeComputed()">Make computed</button>
                  } @else {
                    <fs-expression-editor
                      label="Computed value"
                      [root]="true"
                      [value]="$any(sel.schema['x-computed'])"
                      [pointers]="fieldPointers()"
                      (valueChange)="setComputedExpr($event)"
                    />
                    <button type="button" [class]="k.button" (click)="setComputedExpr(undefined)">Remove computed</button>
                    <details>
                      <summary>JSON</summary>
                      <textarea
                        [class]="k.textarea"
                        aria-label="Computed value JSON"
                        [value]="json(sel.schema['x-computed'])"
                        (change)="setComputed($any($event.target).value)"
                      ></textarea>
                    </details>
                  }
                </div>
                <label class="fs-builder-row"
                  ><span [class]="k.label">Widget</span>
                  <select [class]="k.select" (change)="uiProperty(['options', 'widget'], $any($event.target).value || undefined)">
                    <option value="">auto</option>
                    @for (w of widgets; track w) {
                      <option [value]="w" [selected]="sel.widget === w">{{ w }}</option>
                    }
                  </select></label
                >
              }
              <label class="fs-builder-row"
                ><span [class]="k.label">Label</span>
                <input [class]="k.input" [value]="sel.label" (change)="uiProperty(['label'], $any($event.target).value || undefined)"
              /></label>
              @if (sel.pointer !== null) {
                <label class="fs-builder-row"
                  ><span [class]="k.label">Help text</span>
                  <input
                    [class]="k.input"
                    [value]="sel.help"
                    (change)="uiProperty(['options', 'help'], $any($event.target).value || undefined)"
                /></label>
              }
              <h4>Rules</h4>
              @for (rule of sel.rules; track $index) {
                <div class="fs-builder-row">
                  <code>{{ json(rule) }}</code>
                  <button type="button" [class]="k.button" (click)="removeRule($index)">Remove rule</button>
                </div>
              }
              <fieldset class="fs-builder-row">
                <legend [class]="k.label">Add rule</legend>
                <select [class]="k.select" aria-label="Effect" (change)="draftEffect.set($any($event.target).value)">
                  @for (e of effects; track e) {
                    <option [value]="e" [selected]="draftEffect() === e">{{ e }}</option>
                  }
                </select>
                <select [class]="k.select" aria-label="When field" (change)="draftField.set($any($event.target).value)">
                  <option value="">— field —</option>
                  @for (p of fieldPointers(); track p) {
                    <option [value]="p" [selected]="draftField() === p">{{ p }}</option>
                  }
                </select>
                <select [class]="k.select" aria-label="Operator" (change)="draftOp.set($any($event.target).value)">
                  @for (o of operators; track o) {
                    <option [value]="o" [selected]="draftOp() === o">{{ o }}</option>
                  }
                </select>
                <input
                  [class]="k.input"
                  aria-label="Value (JSON or text)"
                  [value]="draftValue()"
                  (input)="draftValue.set($any($event.target).value)"
                />
                <button type="button" [class]="k.button" [disabled]="!draftField()" (click)="addRule()">Add rule</button>
              </fieldset>
              <details class="fs-builder-row">
                <summary>Advanced condition</summary>
                <fs-expression-editor
                  label="Rule condition"
                  [root]="true"
                  [value]="draftExpr()"
                  [pointers]="fieldPointers()"
                  (valueChange)="draftExpr.set($event ?? true)"
                />
                <button type="button" [class]="k.button" (click)="addExprRule()">Add rule with this condition</button>
              </details>
              @if (sel.pointer !== null) {
                <h4>Used by</h4>
                @for (r of sel.references; track r.at) {
                  <p class="fs-builder-detail">{{ r.kind }} · {{ r.at }}</p>
                } @empty {
                  <p class="fs-builder-detail">Nothing else refers to this field.</p>
                }
              }
            } @else {
              <p>Select an element on the canvas.</p>
            }
            <h4>Diagnostics</h4>
            @for (d of diagnostics(); track $index) {
              <p [class]="d.severity === 'error' ? k.error : k.help">
                {{ d.code }}: {{ d.message }}
                @if (d.at) {
                  <code>{{ d.at }}</code>
                }
              </p>
            } @empty {
              <p class="fs-builder-detail">No problems.</p>
            }
          </section>
        </div>
      }
    }
  `,
})
export class FsBuilderComponent {
  /** Initial contract. Changing it later replaces the document (undoable). */
  readonly document = input<BuilderDocumentInput | undefined>(undefined);
  readonly changed = output<BuilderDocument>();
  readonly exported = output<string>();
  readonly published = output<BuilderDocument>();

  protected readonly config = inject(FORMSPEC_CONFIG);
  readonly builder: Builder = createBuilder();
  private readonly version = signal(0);
  readonly selected = signal<string | null>(null);
  protected readonly view = signal<View>('design');
  protected readonly message = signal('');
  protected readonly codeDraft = signal<string | null>(null);
  protected readonly draftEffect = signal<RuleEffect>('SHOW');
  protected readonly draftField = signal('');
  protected readonly draftOp = signal('==');
  protected readonly draftValue = signal('true');
  protected readonly draftExpr = signal<Expr>({ compare: [{ ref: '/' }, '==', true] });

  protected readonly views: { id: View; label: string }[] = [
    { id: 'design', label: 'Design' },
    { id: 'code', label: 'Code' },
    { id: 'form', label: 'Preview form' },
    { id: 'wizard', label: 'Preview wizard' },
  ];
  protected readonly types = TYPES;
  protected readonly formats = FORMATS;
  protected readonly effects = EFFECTS;
  protected readonly operators = OPERATORS;
  protected readonly widgets = DEFAULT_WIDGETS.map((w) => w.id);
  protected readonly paletteGroups = (['field', 'layout', 'advanced'] as const)
    .map((name) => ({ name, items: DEFAULT_PALETTE.filter((p) => p.category === name) }))
    .filter((g) => g.items.length);

  readonly doc = computed(() => {
    this.version();
    return this.builder.doc;
  });
  protected readonly diagnostics = computed<readonly Diagnostic[]>(() => {
    this.version();
    return this.builder.diagnostics;
  });
  protected readonly errorCount = computed(() => this.diagnostics().filter((d) => d.severity === 'error').length);
  protected readonly warningCount = computed(() => this.diagnostics().filter((d) => d.severity === 'warning').length);
  protected readonly canUndo = computed(() => {
    this.version();
    return this.builder.canUndo;
  });
  protected readonly canRedo = computed(() => {
    this.version();
    return this.builder.canRedo;
  });
  protected readonly serialized = computed(() => {
    this.version();
    return this.builder.serialize();
  });
  private readonly entries = computed(() => uiEntries(this.doc().uiSchema));

  protected readonly canvas = computed<CanvasNode>(() => {
    const entries = this.entries();
    const build = (entry: UiEntry): CanvasNode => {
      const kids = entries.filter((e) => e.parent === entry && !e.isDetail);
      const detail = entries.find((e) => e.parent === entry && e.isDetail);
      const children = [...kids, ...(detail ? [detail] : [])].map(build);
      const { label, detail: info } = labelOf(entry, this.builder);
      return {
        id: entry.id ?? '',
        type: entry.type ?? '?',
        label,
        detail: entry.isDetail ? `item layout · ${info}` : info,
        container: CONTAINERS.has(entry.type ?? ''),
        children,
        index: entry.index ?? 0,
        siblings: entry.parent ? entries.filter((e) => e.parent === entry.parent && !e.isDetail).length : 1,
        parentId: entry.parent?.id,
      };
    };
    return build(entries[0]);
  });

  protected readonly selection = computed(() => {
    const id = this.selected();
    if (!id) return null;
    const entry = findUiElement(this.doc().uiSchema, id);
    if (!entry) return null;
    const el = entry.element as { label?: unknown; options?: { widget?: unknown; help?: unknown }; rule?: UiRule; rules?: UiRule[] };
    const rules = [...(el.rule ? [el.rule] : []), ...(el.rules ?? [])];
    const pointer = entry.type === 'Control' && entry.target ? formatPointer(entry.target) : null;
    const node = pointer !== null ? this.builder.plan.byPointer.get(pointer) : undefined;
    const planNode = node !== undefined ? this.builder.plan.nodes[node] : undefined;
    return {
      id,
      type: entry.type ?? '',
      pointer,
      key: entry.target?.[entry.target.length - 1] ?? '',
      schema: (planNode?.schema ?? {}) as Readonly<Record<string, unknown>>,
      required: planNode?.requiredStatic ?? false,
      label: typeof el.label === 'string' ? el.label : '',
      help: typeof el.options?.help === 'string' ? el.options.help : '',
      widget: typeof el.options?.widget === 'string' ? el.options.widget : '',
      rules,
      references: pointer ? this.builder.dependentsOf(pointer).filter((r) => !r.internal) : [],
    };
  });

  protected readonly fieldPointers = computed(() => {
    this.version();
    return this.builder.plan.nodes.filter((n) => n.wildcards === 0 && n.kind === 'scalar').map((n) => n.pointer);
  });

  private carriedData: JsonValue | undefined;
  /** Live preview: a session on the compiled plan; simulated data is carried over between edits. */
  protected readonly preview = signal<FormspecSessionRef | null>(null);

  constructor() {
    effect((onCleanup) => {
      this.version();
      if (this.errorCount() > 0) {
        this.preview.set(null);
        return;
      }
      let ref: FormspecSessionRef;
      try {
        ref = new FormspecSessionRef(
          createFormSessionSync(this.builder.plan, { data: this.carriedData }),
          createWidgetRegistry(this.config.registrations),
        );
      } catch {
        this.preview.set(null);
        return;
      }
      this.preview.set(ref);
      onCleanup(() => {
        this.carriedData = ref.session.data;
        ref.destroy();
        ref.session.dispose();
      });
    });
    this.builder.subscribe(() => {
      this.version.update((v) => v + 1);
      this.changed.emit(this.builder.doc);
    });
    effect(() => {
      const initial = this.document();
      if (initial) untracked(() => this.report(this.builder.replace(initial, 'Load').diagnostics));
    });
  }

  select(id: string): void {
    this.selected.set(id);
    this.message.set('');
  }

  protected setView(view: View): void {
    this.codeDraft.set(null);
    this.view.set(view);
  }

  protected undo(): void {
    this.builder.undo();
  }

  protected redo(): void {
    this.builder.redo();
  }

  run(cmd: Command | Command[], label?: string): boolean {
    const res = this.builder.execute(cmd, label);
    this.report(res.diagnostics);
    return res.ok;
  }

  private report(diagnostics: readonly Diagnostic[]): void {
    const error = diagnostics.find((d) => d.severity === 'error');
    this.message.set(error ? error.message : '');
  }

  /** Container for palette additions: the selected container, else the selected element's parent, else the root. */
  private targetContainer(explicit?: string): UiEntry {
    const entries = this.entries();
    const pick = explicit ?? this.selected() ?? entries[0].id;
    let entry = entries.find((e) => e.id === pick) ?? entries[0];
    if (!CONTAINERS.has(entry.type ?? '')) entry = entry.parent ?? entries[0];
    return entry;
  }

  addFromPalette(id: string, containerId?: string): void {
    const item: PaletteItem | undefined = DEFAULT_PALETTE.find((p) => p.id === id);
    if (!item) return;
    const container = this.targetContainer(containerId);
    if (!container.id) return;
    const parent = formatPointer(container.context ?? []);
    if (item.category === 'layout' && !item.create('x').schema) {
      this.run({ type: 'addUiElement', container: container.id, element: item.create(item.label).ui }, `Add ${item.label}`);
      return;
    }
    let n = 1;
    while (this.builder.plan.byPointer.has(`${parent}/${item.id}${n}`)) n++;
    const key = `${item.id}${n}`;
    const creation = item.create(key);
    if (!creation.schema) {
      this.run({ type: 'addUiElement', container: container.id, element: creation.ui }, `Add ${item.label}`);
      return;
    }
    if (
      this.run(
        { type: 'addField', parent, key, schema: creation.schema, ui: { container: container.id, element: creation.ui } },
        `Add ${item.label}`,
      )
    ) {
      const added = this.entries().find((e) => e.type === 'Control' && e.target && formatPointer(e.target) === `${parent}/${key}`);
      if (added?.id) this.selected.set(added.id);
    }
  }

  protected onPaletteDrag(event: DragEvent, item: PaletteItem): void {
    event.dataTransfer?.setData('application/x-fs-palette', item.id);
  }

  move(node: CanvasNode, delta: number): void {
    if (node.parentId) this.run({ type: 'moveUiElement', id: node.id, container: node.parentId, index: node.index + delta }, 'Move');
  }

  moveInto(id: string, container: string, index: number): void {
    this.run({ type: 'moveUiElement', id, container, index }, 'Move');
  }

  remove(node: CanvasNode): void {
    const sel = this.selection();
    if (node.type === 'Control' && sel?.pointer) {
      const ok = this.run({ type: 'removeField', pointer: sel.pointer, mode: 'refuse' }, 'Delete field');
      if (!ok) this.message.set(`${this.message()} (other fields refer to it; see "Used by")`);
      else this.selected.set(null);
      return;
    }
    if (this.run({ type: 'removeUiElement', id: node.id }, 'Delete element')) this.selected.set(null);
  }

  protected rename(newKey: string): void {
    const sel = this.selection();
    if (sel?.pointer && newKey && newKey !== sel.key) this.run({ type: 'renameField', pointer: sel.pointer, newKey }, 'Rename');
  }

  protected keyword(keyword: string, value: JsonValue | undefined): void {
    const sel = this.selection();
    if (sel?.pointer) this.run({ type: 'setKeyword', pointer: sel.pointer, keyword, value }, `Set ${keyword}`);
  }

  protected numberKeyword(keyword: string, raw: string): void {
    this.keyword(keyword, raw === '' ? undefined : Number(raw));
  }

  protected enumText(value: unknown): string {
    return Array.isArray(value) ? value.join(', ') : '';
  }

  protected setEnum(text: string): void {
    const values = text
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    this.keyword('enum', values.length ? values : undefined);
  }

  protected setRequired(required: boolean): void {
    const sel = this.selection();
    if (sel?.pointer) this.run({ type: 'setRequired', pointer: sel.pointer, required }, 'Required');
  }

  protected setComputed(text: string): void {
    const sel = this.selection();
    if (!sel?.pointer) return;
    if (text.trim() === '') {
      this.run({ type: 'setComputed', pointer: sel.pointer }, 'Remove computed');
      return;
    }
    try {
      this.run({ type: 'setComputed', pointer: sel.pointer, expr: JSON.parse(text) }, 'Computed');
    } catch (e) {
      this.message.set(`Invalid JSON: ${(e as Error).message}`);
    }
  }

  protected makeComputed(): void {
    const sel = this.selection();
    const first = this.fieldPointers().find((p) => p !== sel?.pointer) ?? '/';
    this.setComputedExpr({ ref: first });
  }

  protected setComputedExpr(expr: Expr | undefined): void {
    const sel = this.selection();
    if (!sel?.pointer) return;
    this.run(
      expr === undefined ? { type: 'setComputed', pointer: sel.pointer } : { type: 'setComputed', pointer: sel.pointer, expr },
      'Computed',
    );
  }

  protected addExprRule(): void {
    const sel = this.selection();
    if (sel)
      this.run(
        { type: 'setRule', id: sel.id, rules: [...sel.rules, { effect: this.draftEffect(), condition: { expr: this.draftExpr() } }] },
        'Add rule',
      );
  }

  protected uiProperty(path: string[], value: JsonValue | undefined): void {
    const id = this.selected();
    if (id) this.run({ type: 'setUiProperty', id, path, value }, 'Appearance');
  }

  protected addRule(): void {
    const sel = this.selection();
    if (!sel || !this.draftField()) return;
    let value: JsonValue;
    try {
      value = JSON.parse(this.draftValue()) as JsonValue;
    } catch {
      value = this.draftValue();
    }
    const right = Array.isArray(value) || (value !== null && typeof value === 'object') ? { literal: value } : value;
    const rule: UiRule = {
      effect: this.draftEffect(),
      condition: { expr: { compare: [{ ref: this.draftField() }, this.draftOp() as '==', right] } },
    };
    this.run({ type: 'setRule', id: sel.id, rules: [...sel.rules, rule] }, 'Add rule');
  }

  protected removeRule(index: number): void {
    const sel = this.selection();
    if (sel) this.run({ type: 'setRule', id: sel.id, rules: sel.rules.filter((_, i) => i !== index) }, 'Remove rule');
  }

  protected applyCode(): void {
    const text = this.codeDraft();
    if (text === null) return;
    const res = this.builder.importText(text, 'Edit code');
    this.report(res.diagnostics);
    if (res.ok) this.codeDraft.set(null);
  }

  protected json(value: unknown): string {
    return value === undefined ? '' : JSON.stringify(value);
  }
}
