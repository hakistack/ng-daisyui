import type { ControlRender, OptionItem } from '@hakistack/formspec';

/** DOM-friendly id for a rendered element key. */
export function domId(key: string, suffix = ''): string {
  return `fs-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}${suffix ? '-' + suffix : ''}`;
}

const INPUT_TYPES: Record<string, string> = {
  text: 'text',
  email: 'email',
  url: 'url',
  password: 'password',
  tel: 'tel',
  number: 'number',
  integer: 'number',
  date: 'date',
  datetime: 'datetime-local',
  time: 'time',
  color: 'color',
  range: 'range',
};

export function inputType(widget: string): string {
  return INPUT_TYPES[widget] ?? 'text';
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Contract value → value of an `<input>` of the widget's type. */
export function toInputValue(widget: string, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (widget === 'datetime' && typeof value === 'string') {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  if (widget === 'time' && typeof value === 'string') return value.slice(0, 5);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * `<input>` value → contract value. Empty text becomes `undefined` (the location is removed, so `required` applies
 * instead of an empty string sneaking through); numbers parse to numbers; local date-times become ISO instants.
 */
export function fromInputValue(widget: string, raw: string): unknown {
  if (raw === '') return undefined;
  switch (widget) {
    case 'number':
    case 'range':
    case 'integer': {
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'datetime': {
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
    }
    case 'time':
      return raw.length === 5 ? `${raw}:00` : raw;
    default:
      return raw;
  }
}

/** Options are addressed by index in the DOM so non-string enum values (numbers, booleans, null) round-trip exactly. */
export function optionIndex(choices: readonly OptionItem[] | undefined, value: unknown): string {
  if (!choices) return '';
  const json = JSON.stringify(value);
  const i = choices.findIndex((c) => JSON.stringify(c.value) === json);
  return i < 0 ? '' : String(i);
}

export function optionValue(choices: readonly OptionItem[] | undefined, index: string): unknown {
  if (!choices || index === '') return undefined;
  return choices[Number(index)]?.value;
}

export function showIssues(control: ControlRender, mode: 'touched' | 'always' | 'never'): boolean {
  if (mode === 'never' || control.issues.length === 0) return false;
  return mode === 'always' || control.touched;
}
