/**
 * Pure helpers of the Formspec Lab (projects/shared-demos/demos/formspec-lab-demo.component.ts): scenarios,
 * contract loading checks, and read-only projections of a plan/session for the inspector. No Angular here.
 */
import { FormspecSessionRef } from '@hakistack/formspec-angular';
import {
  formatPointer,
  type DerivationKind,
  type FormManifest,
  type FormPlan,
  type FormSession,
  type JsonValue,
  type WidgetRegistry,
  type WriteOptions,
  type WriteResult,
} from '@hakistack/formspec';

export type ScenarioId = 'contact' | 'onboarding' | 'inspection.v1' | 'inspection.v2';

export interface Scenario {
  readonly id: ScenarioId;
  /** File name under `formspec-examples/` (copied from projects/hakistack/formspec/examples by angular.json). */
  readonly file: string;
  readonly label: { readonly en: string; readonly es: string };
  readonly note: { readonly en: string; readonly es: string };
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'contact',
    file: 'contact.manifest.json',
    label: { en: 'Contact', es: 'Contacto' },
    note: {
      en: 'Seven fields, a conditional requirement (phone when preferred) and a hidden value excluded from the output.',
      es: 'Siete campos, un requisito condicional (teléfono si es el preferido) y un valor oculto que se excluye de la salida.',
    },
  },
  {
    id: 'onboarding',
    file: 'onboarding.manifest.json',
    label: { en: 'Onboarding', es: 'Alta de empleado' },
    note: {
      en: 'Four steps (Categorization), computed full name, salary and cost, conditional branches, an array of dependents and a cross-field rule.',
      es: 'Cuatro pasos (Categorization), nombre completo, salario y coste calculados, ramas condicionales, un array de dependientes y una regla entre campos.',
    },
  },
  {
    id: 'inspection.v1',
    file: 'inspection.v1.manifest.json',
    label: { en: 'Inspection v1', es: 'Inspección v1' },
    note: {
      en: 'Hundreds of fields; counts by annotation (x-inspection.severity), a score and a verdict computed without any app code.',
      es: 'Cientos de campos; conteos por anotación (x-inspection.severity), una puntuación y un veredicto calculados sin código de la app.',
    },
  },
  {
    id: 'inspection.v2',
    file: 'inspection.v2.manifest.json',
    label: { en: 'Inspection v2', es: 'Inspección v2' },
    note: {
      en: 'The next version of the inspection: a renamed array, a tighter constraint and new fields. Compare it with v1 and migrate v1 data.',
      es: 'La siguiente versión de la inspección: un array renombrado, una restricción más estricta y campos nuevos. Compárala con la v1 y migra datos de la v1.',
    },
  },
];

/** Minimal envelope check before compiling (the compiler reports everything about schema and UI schema). */
export function asManifest(value: unknown, file: string): FormManifest {
  const v = value as Partial<FormManifest> | null;
  if (!v || typeof v !== 'object' || v.formspec !== '1' || typeof v.id !== 'string' || typeof v.schema !== 'object') {
    throw new Error(`${file} is not a formspec manifest`);
  }
  return v as FormManifest;
}

/** v1 data used by "Migrate v1 data" when the v1 scenario was never filled in this visit. */
export const SAMPLE_V1_DATA: JsonValue = {
  property: 'Elm St 12',
  inspector: 'J. Doe',
  date: '2026-11-18',
  findings: [{ location: 'Lobby', severity: 'low', notes: 'Peeling paint near the entrance. '.repeat(30).trim() }],
};

/** Session view that times every write (write + propagation + change notification), for the Performance tab. */
export class TimedSessionRef extends FormspecSessionRef {
  constructor(
    session: FormSession,
    widgets: WidgetRegistry,
    private readonly onWrite: (ms: number, what: string) => void,
  ) {
    super(session, widgets);
  }

  private timed(what: string, write: () => WriteResult): WriteResult {
    const start = performance.now();
    const result = write();
    this.onWrite(performance.now() - start, what);
    return result;
  }

  override setValue(pointer: string, value: unknown, options?: WriteOptions): WriteResult {
    return this.timed(`setValue ${pointer}`, () => super.setValue(pointer, value, options));
  }

  override patch(values: Readonly<Record<string, unknown>>): WriteResult {
    return this.timed('patch', () => super.patch(values));
  }

  override insertItem(arrayPointer: string, value?: unknown, index?: number): WriteResult {
    return this.timed(`insertItem ${arrayPointer}`, () => super.insertItem(arrayPointer, value, index));
  }

  override removeItem(itemPointer: string): WriteResult {
    return this.timed(`removeItem ${itemPointer}`, () => super.removeItem(itemPointer));
  }

  override moveItem(arrayPointer: string, from: number, to: number): WriteResult {
    return this.timed(`moveItem ${arrayPointer}`, () => super.moveItem(arrayPointer, from, to));
  }
}

/** One open scenario: its contract, compiled plan, session view and the timings of getting there. */
export interface LabState {
  readonly scenario: ScenarioId;
  readonly manifest: FormManifest;
  /** Size of the fetched contract text. */
  readonly bytes: number;
  readonly fetchMs: number;
  readonly compileMs: number;
  readonly openMs: number;
  readonly plan: FormPlan;
  readonly ref: TimedSessionRef;
}

export interface LastWrite {
  readonly ms: number;
  readonly what: string;
}

export interface ComputedRow {
  /** Concrete pointer of one instance (`/items/0/total`). */
  readonly pointer: string;
  /** Template pointer of the plan node (`/items/*\/total`). */
  readonly templatePointer: string;
  readonly value: string;
}

/** Every computed location of the plan, expanded to its current instances, with its current value. */
export function computedRows(session: FormSession): ComputedRow[] {
  const rows: ComputedRow[] = [];
  for (const node of session.plan.nodes) {
    if (node.computed === undefined) continue;
    const instances = session.instancesOf(node.id);
    if (!instances.length) rows.push({ pointer: node.pointer, templatePointer: node.pointer, value: '— (no instances)' });
    for (const tokens of instances) {
      const pointer = formatPointer(tokens);
      const value = session.get(pointer);
      rows.push({ pointer, templatePointer: node.pointer, value: value === undefined ? 'undefined' : JSON.stringify(value) });
    }
  }
  return rows;
}

export interface DerivationRow {
  readonly id: number;
  readonly kind: DerivationKind;
  readonly owner: string;
  readonly deps: readonly string[];
  readonly rank: number;
  readonly broken: boolean;
}

/** The plan's dependency graph as a list: each derivation's owner location and the locations it reads. */
export function derivationRows(plan: FormPlan): DerivationRow[] {
  return plan.derivations.map((d) => ({
    id: d.id,
    kind: d.kind,
    owner: plan.nodes[d.owner]?.pointer || '/',
    deps: [...new Set(d.deps.map((e) => plan.nodes[e.node]?.pointer || '/'))],
    rank: d.rank,
    broken: d.broken,
  }));
}

export function pretty(value: unknown): string {
  return value === undefined ? 'undefined' : JSON.stringify(value, null, 2);
}

/** Milliseconds with a precision that fits the magnitude (0.026 ms, 4.69 ms, 51.3 ms). */
export function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${value < 1 ? value.toFixed(3) : value < 10 ? value.toFixed(2) : value.toFixed(1)} ms`;
}
