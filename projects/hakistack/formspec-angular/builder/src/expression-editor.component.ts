import { ChangeDetectionStrategy, Component, computed, forwardRef, input, output } from '@angular/core';
import { compileExpr, DEFAULT_LIMITS, type CompareOp, type Expr, type JsonValue } from '@hakistack/formspec';

type Kind =
  | 'number'
  | 'text'
  | 'boolean'
  | 'null'
  | 'ref'
  | 'add'
  | 'mul'
  | 'sub'
  | 'div'
  | 'sum'
  | 'count'
  | 'min'
  | 'max'
  | 'average'
  | 'all'
  | 'any'
  | 'not'
  | 'compare'
  | 'cases'
  | 'concat'
  | 'coalesce'
  | 'round'
  | 'json';

const KINDS: { id: Kind; label: string }[] = [
  { id: 'number', label: 'Number' },
  { id: 'text', label: 'Text' },
  { id: 'boolean', label: 'True / false' },
  { id: 'null', label: 'Empty (null)' },
  { id: 'ref', label: 'Field value' },
  { id: 'add', label: 'Add (+)' },
  { id: 'sub', label: 'Subtract (−)' },
  { id: 'mul', label: 'Multiply (×)' },
  { id: 'div', label: 'Divide (÷)' },
  { id: 'round', label: 'Round' },
  { id: 'sum', label: 'Sum of' },
  { id: 'count', label: 'Count of' },
  { id: 'min', label: 'Minimum of' },
  { id: 'max', label: 'Maximum of' },
  { id: 'average', label: 'Average of' },
  { id: 'compare', label: 'Compare' },
  { id: 'all', label: 'All true' },
  { id: 'any', label: 'Any true' },
  { id: 'not', label: 'Not' },
  { id: 'cases', label: 'Cases (if … then …)' },
  { id: 'concat', label: 'Join text' },
  { id: 'coalesce', label: 'First non-empty' },
  { id: 'json', label: 'JSON (advanced)' },
];
const VARIADIC = new Set<Kind>(['add', 'mul', 'concat', 'coalesce', 'all', 'any']);
const AGGREGATES = new Set<Kind>(['sum', 'count', 'min', 'max', 'average', 'all', 'any']);
const PAIRS = new Set<Kind>(['sub', 'div']);
const COMPARE: CompareOp[] = ['==', '!=', '<', '<=', '>', '>=', 'in', 'notIn', 'contains'];

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function kindOf(e: Expr | undefined): Kind {
  if (e === undefined) return 'null';
  if (e === null) return 'null';
  if (typeof e === 'number') return 'number';
  if (typeof e === 'string') return 'text';
  if (typeof e === 'boolean') return 'boolean';
  if (!isObj(e)) return 'json';
  const keys = Object.keys(e);
  if (keys.length !== 1) return 'json';
  const k = keys[0] as Kind;
  const arg = (e as Obj)[k];
  if (k === 'ref') return typeof arg === 'string' ? 'ref' : 'json';
  if (VARIADIC.has(k) || AGGREGATES.has(k)) return Array.isArray(arg) || (AGGREGATES.has(k) && isObj(arg)) ? k : 'json';
  if (PAIRS.has(k)) return Array.isArray(arg) && arg.length === 2 ? k : 'json';
  if (k === 'compare') return Array.isArray(arg) && arg.length === 3 ? 'compare' : 'json';
  if (k === 'not') return 'not';
  if (k === 'round') return Array.isArray(arg) && (arg.length === 1 || arg.length === 2) ? 'round' : 'json';
  if (k === 'cases') return Array.isArray(arg) && arg.length > 0 ? 'cases' : 'json';
  return 'json';
}

/**
 * Visual editor for formspec expressions. Edits the JSON AST directly (no text format in between), so what it
 * produces is exactly what the engine runs. Anything it has no form for (lookups, plugin operations, object literals)
 * stays editable as JSON for that node only.
 */
@Component({
  selector: 'fs-expression-editor',
  imports: [forwardRef(() => FsExpressionEditorComponent)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    .fs-expr {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      border-left: 2px solid color-mix(in srgb, currentColor 25%, transparent);
      padding-left: 0.5rem;
    }
    .fs-expr-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      align-items: center;
    }
    .fs-expr-hint {
      font-size: 0.75rem;
      opacity: 0.75;
      margin: 0;
    }
    .fs-expr-error {
      font-size: 0.75rem;
      color: #b91c1c;
      margin: 0;
    }
  `,
  template: `
    @let v = value();
    @let k = kind();
    <div class="fs-expr" role="group" [attr.aria-label]="label()">
      <div class="fs-expr-row">
        <select [attr.aria-label]="label() + ': kind'" (change)="changeKind($any($event.target).value)">
          @for (opt of kinds; track opt.id) {
            <option [value]="opt.id" [selected]="opt.id === k">{{ opt.label }}</option>
          }
        </select>
        @switch (k) {
          @case ('number') {
            <input type="number" [attr.aria-label]="label() + ': number'" [value]="v" (change)="emitNumber($any($event.target).value)" />
          }
          @case ('text') {
            <input [attr.aria-label]="label() + ': text'" [value]="v" (change)="valueChange.emit($any($event.target).value)" />
          }
          @case ('boolean') {
            <select [attr.aria-label]="label() + ': value'" (change)="valueChange.emit($any($event.target).value === 'true')">
              <option value="true" [selected]="v === true">true</option>
              <option value="false" [selected]="v === false">false</option>
            </select>
          }
          @case ('ref') {
            <select [attr.aria-label]="label() + ': field'" (change)="valueChange.emit({ ref: $any($event.target).value })">
              @for (p of refOptions(); track p) {
                <option [value]="p" [selected]="p === refValue()">{{ p }}</option>
              }
            </select>
            <input
              class="fs-expr-hint"
              [attr.aria-label]="label() + ': pointer'"
              [value]="refValue()"
              (change)="valueChange.emit({ ref: $any($event.target).value })"
            />
          }
          @case ('round') {
            <label
              >digits <input type="number" min="0" max="15" [value]="arg(1) ?? 0" (change)="setArg(1, toNumber($any($event.target).value))"
            /></label>
          }
          @case ('compare') {
            <select [attr.aria-label]="label() + ': operator'" (change)="setArg(1, $any($event.target).value)">
              @for (op of compareOps; track op) {
                <option [value]="op" [selected]="op === arg(1)">{{ op }}</option>
              }
            </select>
          }
        }
        @if (aggregate()) {
          <select [attr.aria-label]="label() + ': over'" (change)="setAggregateMode($any($event.target).value)">
            <option value="list" [selected]="!selectorMode()">a list of values</option>
            <option value="path" [selected]="selectorMode()">every value at a path</option>
          </select>
        }
      </div>

      @switch (k) {
        @case ('json') {
          <textarea [attr.aria-label]="label() + ': JSON'" [value]="json()" (change)="emitJson($any($event.target).value)"></textarea>
        }
        @case ('not') {
          <fs-expression-editor
            [value]="$any(v).not"
            [pointers]="pointers()"
            [label]="label() + ' › value'"
            (valueChange)="emitWrapped('not', $event)"
          />
        }
        @case ('round') {
          <fs-expression-editor [value]="arg(0)" [pointers]="pointers()" [label]="label() + ' › value'" (valueChange)="setArg(0, $event)" />
        }
        @case ('compare') {
          <fs-expression-editor [value]="arg(0)" [pointers]="pointers()" [label]="label() + ' › left'" (valueChange)="setArg(0, $event)" />
          <fs-expression-editor [value]="arg(2)" [pointers]="pointers()" [label]="label() + ' › right'" (valueChange)="setArg(2, $event)" />
        }
        @case ('cases') {
          @for (branch of branches(); track $index; let i = $index) {
            @if (branch.else !== undefined) {
              <p class="fs-expr-hint">otherwise</p>
              <fs-expression-editor
                [value]="branch.else"
                [pointers]="pointers()"
                [label]="label() + ' › otherwise'"
                (valueChange)="setBranch(i, 'else', $event)"
              />
            } @else {
              <p class="fs-expr-hint">when</p>
              <fs-expression-editor
                [value]="branch.when"
                [pointers]="pointers()"
                [label]="label() + ' › when ' + (i + 1)"
                (valueChange)="setBranch(i, 'when', $event)"
              />
              <p class="fs-expr-hint">then</p>
              <fs-expression-editor
                [value]="branch.then"
                [pointers]="pointers()"
                [label]="label() + ' › then ' + (i + 1)"
                (valueChange)="setBranch(i, 'then', $event)"
              />
              <button type="button" (click)="removeBranch(i)" [disabled]="branches().length < 2">Remove case</button>
            }
          }
          <button type="button" (click)="addBranch()">Add case</button>
        }
        @default {
          @if (selectorMode()) {
            <label class="fs-expr-row"
              >path
              <input
                [attr.aria-label]="label() + ': path'"
                placeholder="/items/*/total"
                [value]="selector()['path'] ?? ''"
                (change)="setSelector('path', $any($event.target).value)"
              />
            </label>
            <p class="fs-expr-hint">Use * for every array item, a relative pointer (1/…) for siblings.</p>
          } @else if (listMode()) {
            @for (item of list(); track $index; let i = $index) {
              <div class="fs-expr-row">
                <fs-expression-editor
                  [value]="item"
                  [pointers]="pointers()"
                  [label]="label() + ' › ' + (i + 1)"
                  (valueChange)="setArg(i, $event)"
                />
                <button
                  type="button"
                  [attr.aria-label]="'Remove ' + label() + ' › ' + (i + 1)"
                  (click)="removeArg(i)"
                  [disabled]="pairs() || list().length < 2"
                >
                  ✕
                </button>
              </div>
            }
            @if (!pairs()) {
              <button type="button" (click)="addArg()">Add value</button>
            }
          }
        }
      }
      @if (root() && error()) {
        <p class="fs-expr-error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class FsExpressionEditorComponent {
  readonly value = input<Expr | undefined>(undefined);
  /** Data pointers offered for field references. */
  readonly pointers = input<readonly string[]>([]);
  readonly label = input('Expression');
  /** Show compile diagnostics (on the outermost editor only). */
  readonly root = input(false);
  readonly valueChange = output<Expr | undefined>();

  protected readonly kinds = KINDS;
  protected readonly compareOps = COMPARE;
  protected readonly kind = computed(() => kindOf(this.value()));
  private readonly key = computed(() => this.kind());
  protected readonly aggregate = computed(() => AGGREGATES.has(this.kind()));
  protected readonly pairs = computed(() => PAIRS.has(this.kind()));
  private readonly payload = computed(() => {
    const v = this.value();
    return isObj(v) ? (v as Obj)[this.key()] : undefined;
  });
  protected readonly selectorMode = computed(() => this.aggregate() && isObj(this.payload()));
  protected readonly listMode = computed(() => Array.isArray(this.payload()));
  protected readonly list = computed(() => (Array.isArray(this.payload()) ? (this.payload() as Expr[]) : []));
  protected readonly selector = computed(() => (isObj(this.payload()) ? (this.payload() as Obj) : {}));
  protected readonly branches = computed(() => this.list() as unknown as { when?: Expr; then?: Expr; else?: Expr }[]);
  protected readonly refValue = computed(() => (isObj(this.value()) ? String((this.value() as Obj)['ref'] ?? '') : ''));
  protected readonly refOptions = computed(() => {
    const current = this.refValue();
    return current && !this.pointers().includes(current) ? [current, ...this.pointers()] : this.pointers();
  });
  protected readonly json = computed(() => JSON.stringify(this.value() ?? null, null, 2));
  protected readonly error = computed(() => {
    const v = this.value();
    if (v === undefined) return '';
    const res = compileExpr(v, '#', { limits: DEFAULT_LIMITS });
    return res.diagnostics.find((d) => d.severity === 'error')?.message ?? '';
  });

  protected arg(i: number): Expr | undefined {
    return this.list()[i];
  }

  protected toNumber(raw: string): number {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }

  protected emitNumber(raw: string): void {
    this.valueChange.emit(this.toNumber(raw));
  }

  protected emitJson(raw: string): void {
    try {
      this.valueChange.emit(JSON.parse(raw) as Expr);
    } catch {
      /* keep the last valid value; the textarea shows what was typed */
    }
  }

  protected emitWrapped(op: string, child: Expr | undefined): void {
    this.valueChange.emit({ [op]: child ?? null } as Expr);
  }

  private emitList(items: unknown[]): void {
    this.valueChange.emit({ [this.key()]: items } as Expr);
  }

  protected setArg(i: number, child: Expr | undefined | JsonValue): void {
    const items = [...this.list()] as unknown[];
    items[i] = child ?? null;
    this.emitList(items);
  }

  protected addArg(): void {
    const k = this.kind();
    const blank: Expr = k === 'concat' ? '' : k === 'all' || k === 'any' ? true : { ref: this.pointers()[0] ?? '/' };
    this.emitList([...this.list(), blank]);
  }

  protected removeArg(i: number): void {
    this.emitList(this.list().filter((_, j) => j !== i));
  }

  protected setAggregateMode(mode: 'list' | 'path'): void {
    this.valueChange.emit({ [this.key()]: mode === 'path' ? { path: '' } : [] } as Expr);
  }

  protected setSelector(member: string, raw: string): void {
    const next: Obj = { ...this.selector() };
    if (raw === '') delete next[member];
    else next[member] = raw;
    if (!('path' in next) && !('where' in next)) next['path'] = '';
    this.valueChange.emit({ [this.key()]: next } as Expr);
  }

  protected setBranch(i: number, part: 'when' | 'then' | 'else', child: Expr | undefined): void {
    const items = this.branches().map((b, j) => (j === i ? { ...b, [part]: child ?? null } : b));
    this.emitList(items);
  }

  protected addBranch(): void {
    const items = [...this.branches()];
    const elseAt = items.findIndex((b) => b.else !== undefined);
    const branch = { when: true as Expr, then: '' as Expr };
    if (elseAt >= 0) items.splice(elseAt, 0, branch);
    else items.push(branch);
    this.emitList(items);
  }

  protected removeBranch(i: number): void {
    this.emitList(this.branches().filter((_, j) => j !== i));
  }

  protected changeKind(kind: Kind): void {
    const first = this.pointers()[0] ?? '/';
    const current = this.value();
    const defaults: Record<Kind, Expr | undefined> = {
      number: 0,
      text: '',
      boolean: true,
      null: null,
      ref: { ref: first },
      add: { add: [{ ref: first }, 0] },
      mul: { mul: [{ ref: first }, 1] },
      sub: { sub: [{ ref: first }, 0] },
      div: { div: [{ ref: first }, 1] },
      sum: { sum: { path: '' } },
      count: { count: { path: '' } },
      min: { min: { path: '' } },
      max: { max: { path: '' } },
      average: { average: { path: '' } },
      all: { all: [true] },
      any: { any: [true] },
      not: { not: current ?? true },
      compare: { compare: [{ ref: first }, '==', ''] },
      cases: { cases: [{ when: true, then: '' }, { else: '' }] },
      concat: { concat: [{ ref: first }, ''] },
      coalesce: { coalesce: [{ ref: first }, ''] },
      round: { round: [current ?? 0, 2] },
      json: current ?? null,
    };
    this.valueChange.emit(defaults[kind]);
  }
}
