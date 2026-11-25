import type { ConditionalLogic, FormConfig, FormFieldConfig } from '@hakistack/ng-daisyui';
import {
  diag,
  type Condition,
  type Diagnostic,
  type Expr,
  type JsonSchemaObject,
  type JsonValue,
  type UiElement,
  type UiRule,
} from '@hakistack/formspec';

export interface DynamicFormConversion {
  readonly schema: JsonSchemaObject;
  readonly uiSchema: UiElement;
  /** Everything that could not be expressed as contract data (functions, Observables, validators…). Never silent. */
  readonly diagnostics: readonly Diagnostic[];
}

const OPS: Record<Exclude<ConditionalLogic['operator'], 'function'>, string> = {
  equals: '==',
  'not-equals': '!=',
  contains: 'contains',
  'greater-than': '>',
  'less-than': '<',
  in: 'in',
  'not-in': 'notIn',
};

function jsonSafe(value: unknown): JsonValue | undefined {
  if (value === undefined || typeof value === 'function') return undefined;
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
  } catch {
    return undefined;
  }
}

function literal(value: JsonValue): Expr {
  return Array.isArray(value) || (value !== null && typeof value === 'object') ? { literal: value } : value;
}

function conditionExpr(list: readonly ConditionalLogic[], at: string, out: Diagnostic[]): Expr | undefined {
  const parts: Expr[] = [];
  for (const c of list) {
    if (c.operator === 'function' || typeof c.value === 'function') {
      out.push(
        diag(
          'UNSUPPORTED_FEATURE',
          `Function condition on "${c.field}" is code, not contract data; express it as a formspec expression`,
          at,
          'warning',
        ),
      );
      return undefined;
    }
    if (c.field.startsWith('__')) {
      out.push(
        diag('UNSUPPORTED_FEATURE', `Condition on "${c.field}" (step context / predicate) has no contract equivalent`, at, 'warning'),
      );
      return undefined;
    }
    const value = jsonSafe(c.value);
    if (value === undefined) {
      out.push(diag('UNSUPPORTED_FEATURE', `Condition value for "${c.field}" is not JSON`, at, 'warning'));
      return undefined;
    }
    parts.push({ compare: [{ ref: `/${c.field}` }, OPS[c.operator] as '==', literal(value)] });
  }
  return parts.length === 1 ? parts[0] : { all: parts };
}

/** `requiredWhen` belongs to the data contract (server and client must agree): an `if` schema per AND-ed conditions. */
function ifSchema(list: readonly ConditionalLogic[]): JsonSchemaObject | undefined {
  const properties: Record<string, JsonSchemaObject> = {};
  const required: string[] = [];
  for (const c of list) {
    const value = jsonSafe(c.value);
    if (c.operator === 'function' || value === undefined || c.field.startsWith('__')) return undefined;
    const p: JsonSchemaObject = { ...(properties[c.field] ?? {}) };
    switch (c.operator) {
      case 'equals':
        p.const = value;
        break;
      case 'not-equals':
        p.not = { const: value };
        break;
      case 'in':
        if (!Array.isArray(value)) return undefined;
        p.enum = value;
        break;
      case 'not-in':
        if (!Array.isArray(value)) return undefined;
        p.not = { enum: value };
        break;
      case 'greater-than':
        if (typeof value !== 'number') return undefined;
        p.exclusiveMinimum = value;
        break;
      case 'less-than':
        if (typeof value !== 'number') return undefined;
        p.exclusiveMaximum = value;
        break;
      case 'contains':
        if (typeof value !== 'string') return undefined;
        p.type = 'string';
        p.pattern = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        break;
    }
    properties[c.field] = p;
    if (!required.includes(c.field)) required.push(c.field);
  }
  return { properties, required };
}

function fieldSchema(f: FormFieldConfig, at: string, out: Diagnostic[]): { schema: JsonSchemaObject; widget?: string } {
  const s: JsonSchemaObject = { title: f.label };
  let widget: string | undefined;
  const choices = Array.isArray(f.choices) ? (f.choices as readonly { value: unknown; label: string }[]) : undefined;
  if (f.choices && !choices)
    out.push(
      diag('UNSUPPORTED_FEATURE', 'Observable choices are runtime data; provide them through an adapter data source', at, 'warning'),
    );
  const options = choices?.map((c) => ({ const: jsonSafe(c.value) ?? null, title: c.label }));
  switch (f.type) {
    case 'number':
    case 'range':
      s.type = 'number';
      if (f.min !== undefined) s.minimum = f.min;
      if (f.max !== undefined) s.maximum = f.max;
      if (f.type === 'range') widget = 'range';
      break;
    case 'checkbox':
    case 'toggle':
      s.type = 'boolean';
      if (f.required) s.const = true;
      if (f.type === 'toggle') widget = 'toggle';
      break;
    case 'select':
    case 'radio':
      if (options) s.oneOf = options;
      if (f.type === 'radio') widget = 'radio';
      break;
    case 'multiselect':
      s.type = 'array';
      s.uniqueItems = true;
      s.items = options ? { oneOf: options } : {};
      break;
    default:
      s.type = 'string';
  }
  if (s.type === 'string') {
    if (f.minLength !== undefined) s.minLength = f.minLength;
    if (f.maxLength !== undefined) s.maxLength = f.maxLength;
    if (f.pattern !== undefined) {
      if (f.pattern instanceof RegExp && f.pattern.flags.replace('u', '') !== '') {
        out.push(diag('UNSUPPORTED_FEATURE', `RegExp flags "${f.pattern.flags}" have no JSON Schema equivalent; dropped`, at, 'warning'));
      }
      s.pattern = f.pattern instanceof RegExp ? f.pattern.source : f.pattern;
    }
    const formats: Partial<Record<string, string>> = {
      email: 'email',
      url: 'uri',
      date: 'date',
      'datetime-local': 'date-time',
      time: 'time',
    };
    if (formats[f.type]) s.format = formats[f.type];
    const widgets: Partial<Record<string, string>> = {
      password: 'password',
      tel: 'tel',
      textarea: 'textarea',
      color: 'color',
      editor: 'textarea',
      file: 'file',
    };
    widget = widgets[f.type];
    if (f.type === 'editor')
      out.push(
        diag(
          'UNSUPPORTED_FEATURE',
          'Rich-text editor fields become textarea widgets; register an "editor" widget to keep rich text',
          at,
          'info',
        ),
      );
    if (f.type === 'file') out.push(diag('UNSUPPORTED_FEATURE', 'File fields need an upload widget registered as "file"', at, 'warning'));
  }
  const dflt = jsonSafe(f.defaultValue);
  if (dflt !== undefined) s.default = dflt;
  if (f.customValidators?.length)
    out.push(
      diag('UNSUPPORTED_FEATURE', `${f.customValidators.length} custom validator(s) are code; use x-rules or a plugin`, at, 'warning'),
    );
  if (f.optionsFrom)
    out.push(
      diag('UNSUPPORTED_FEATURE', 'optionsFrom (dependent async options) is runtime behavior; use an adapter data source', at, 'warning'),
    );
  return { schema: s, widget };
}

/**
 * Converts an `hk-dynamic-form` configuration (from `createForm`, `field.*`, `step`) into a formspec contract.
 * Covers the serializable subset; everything else is reported in `diagnostics`.
 */
export function fromDynamicFormConfig(input: FormConfig | readonly FormFieldConfig[]): DynamicFormConversion {
  const diagnostics: Diagnostic[] = [];
  const config: FormConfig = Array.isArray(input) ? { fields: input as readonly FormFieldConfig[] } : (input as FormConfig);
  const properties: Record<string, JsonSchemaObject> = {};
  const required: string[] = [];
  const allOf: JsonSchemaObject[] = [];

  const control = (f: FormFieldConfig): UiElement | undefined => {
    const at = `fields/${f.key}`;
    const { schema, widget } = fieldSchema(f, at, diagnostics);
    properties[f.key] = schema;
    if (f.required) required.push(f.key);
    if (f.requiredWhen?.length) {
      const cond = ifSchema(f.requiredWhen);
      if (cond) allOf.push({ if: cond, then: { required: [f.key] } });
      else
        diagnostics.push(diag('UNSUPPORTED_FEATURE', `requiredWhen of "${f.key}" is not expressible as a schema condition`, at, 'warning'));
    }
    if (f.hidden || f.type === 'hidden') {
      diagnostics.push(diag('UNSUPPORTED_FEATURE', `"${f.key}" is hidden: kept in the data schema, left out of the UI schema`, at, 'info'));
      return undefined;
    }
    const rules: UiRule[] = [];
    const add = (effect: UiRule['effect'], list: readonly ConditionalLogic[] | undefined) => {
      if (!list?.length) return;
      const expr = conditionExpr(list, at, diagnostics);
      if (expr !== undefined) rules.push({ effect, condition: { expr } as Condition });
    };
    add('SHOW', f.showWhen);
    add('HIDE', f.hideWhen);
    add('DISABLE', f.disabledWhen);
    if (f.disabled) rules.push({ effect: 'DISABLE', condition: { expr: true } });
    const options: Record<string, JsonValue> = {};
    if (widget) options['widget'] = widget;
    if (f.placeholder) options['placeholder'] = f.placeholder;
    if (f.helpText) options['help'] = f.helpText;
    return {
      type: 'Control',
      scope: `#/properties/${f.key.replace(/~/g, '~0').replace(/\//g, '~1')}`,
      label: f.label,
      ...(Object.keys(options).length ? { options } : {}),
      ...(rules.length === 1 ? { rule: rules[0] } : rules.length > 1 ? { rules } : {}),
    } as UiElement;
  };

  let uiSchema: UiElement;
  if (config.steps?.length) {
    uiSchema = {
      type: 'Categorization',
      options: { variant: 'stepper' },
      elements: config.steps.map((step) => ({
        type: 'Category',
        label: step.label,
        elements: step.fields.map(control).filter((x): x is UiElement => !!x),
      })),
    };
  } else {
    uiSchema = { type: 'VerticalLayout', elements: (config.fields ?? []).map(control).filter((x): x is UiElement => !!x) };
  }
  if (config.layout === 'horizontal' || config.layout === 'grid') {
    diagnostics.push(
      diag(
        'UNSUPPORTED_FEATURE',
        `layout "${config.layout}" is presentation: arrange controls with HorizontalLayout / adapter options`,
        'layout',
        'info',
      ),
    );
  }
  const schema: JsonSchemaObject = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    ...(config.title ? { title: config.title } : {}),
    ...(config.description ? { description: config.description } : {}),
    properties,
    ...(required.length ? { required } : {}),
    ...(allOf.length ? { allOf } : {}),
  };
  return { schema, uiSchema, diagnostics };
}
