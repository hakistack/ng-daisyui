import { InjectionToken, Type, inject, makeEnvironmentProviders, type EnvironmentProviders } from '@angular/core';
import { DEFAULT_WIDGETS, type WidgetRegistration } from '@hakistack/formspec';

/** A widget component, or a loader for one (lazy: the chunk is fetched the first time the widget renders). */
export type WidgetEntry = Type<unknown> | { readonly load: () => Promise<Type<unknown>> };

/** Visible texts of the renderer and wizard. Provide translated values; nothing is hard-coded elsewhere. */
export interface FormspecLabels {
  required: string;
  add: string;
  remove: string;
  moveUp: string;
  moveDown: string;
  item: string;
  next: string;
  previous: string;
  submit: string;
  review: string;
  yes: string;
  no: string;
  stepOf: string;
  noItems: string;
  invalidJson: string;
  checking: string;
}

/** CSS classes applied by the default renderer. Empty by default: the markup is semantic and unstyled. */
export interface FormspecClasses {
  form: string;
  vertical: string;
  horizontal: string;
  group: string;
  legend: string;
  tabs: string;
  tab: string;
  tabActive: string;
  panel: string;
  section: string;
  field: string;
  label: string;
  input: string;
  textarea: string;
  select: string;
  checkbox: string;
  toggle: string;
  radio: string;
  range: string;
  help: string;
  error: string;
  button: string;
  buttonPrimary: string;
  arrayItem: string;
  steps: string;
  step: string;
  stepActive: string;
  summary: string;
}

export interface FormspecFeature {
  widgets?: Readonly<Record<string, WidgetEntry>>;
  /** Extra resolution rules (e.g. a widget id selected by format). */
  registrations?: readonly WidgetRegistration[];
  labels?: Partial<FormspecLabels>;
  classes?: Partial<FormspecClasses>;
  /** When issues are shown: after the field is touched (default), always, or never (app renders them itself). */
  showErrors?: 'touched' | 'always' | 'never';
}

export interface FormspecConfig {
  widgets: Readonly<Record<string, WidgetEntry>>;
  registrations: readonly WidgetRegistration[];
  labels: FormspecLabels;
  classes: FormspecClasses;
  showErrors: 'touched' | 'always' | 'never';
}

export const DEFAULT_LABELS: FormspecLabels = {
  required: 'required',
  add: 'Add',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  item: 'Item',
  next: 'Next',
  previous: 'Previous',
  submit: 'Submit',
  review: 'Review',
  yes: 'Yes',
  no: 'No',
  stepOf: 'Step {current} of {total}',
  noItems: 'No items yet.',
  invalidJson: 'Invalid JSON',
  checking: 'Checking…',
};

const EMPTY_CLASSES: FormspecClasses = {
  form: 'fs-form',
  vertical: 'fs-vertical',
  horizontal: 'fs-horizontal',
  group: 'fs-group',
  legend: 'fs-legend',
  tabs: 'fs-tabs',
  tab: 'fs-tab',
  tabActive: 'fs-tab-active',
  panel: 'fs-panel',
  section: 'fs-section',
  field: 'fs-field',
  label: 'fs-label',
  input: 'fs-input',
  textarea: 'fs-textarea',
  select: 'fs-select',
  checkbox: 'fs-checkbox',
  toggle: 'fs-toggle',
  radio: 'fs-radio',
  range: 'fs-range',
  help: 'fs-help',
  error: 'fs-error',
  button: 'fs-button',
  buttonPrimary: 'fs-button fs-button-primary',
  arrayItem: 'fs-array-item',
  steps: 'fs-steps',
  step: 'fs-step',
  stepActive: 'fs-step-active',
  summary: 'fs-summary',
};

/** Multi-provider: every `provideFormspec` call in one injector adds a feature; later features override earlier ones. */
export const FORMSPEC_FEATURES = new InjectionToken<readonly FormspecFeature[]>('FORMSPEC_FEATURES');

/** Built-in widgets, filled by the renderer module (kept here to avoid an import cycle). */
export const BUILT_IN_WIDGETS = new InjectionToken<Readonly<Record<string, WidgetEntry>>>('FORMSPEC_BUILT_IN_WIDGETS', {
  providedIn: 'root',
  factory: () => ({}),
});

function defaultConfig(builtIn: Readonly<Record<string, WidgetEntry>>): FormspecConfig {
  return {
    widgets: { ...builtIn },
    registrations: [...DEFAULT_WIDGETS],
    labels: { ...DEFAULT_LABELS },
    classes: { ...EMPTY_CLASSES },
    showErrors: 'touched',
  };
}

/** Layers features over an existing configuration (an injector's features over its parent's configuration). */
export function applyFeatures(base: FormspecConfig, features: readonly FormspecFeature[]): FormspecConfig {
  const config: FormspecConfig = { ...base };
  for (const f of features) {
    config.widgets = { ...config.widgets, ...f.widgets };
    if (f.registrations)
      config.registrations = [...config.registrations.filter((r) => !f.registrations!.some((n) => n.id === r.id)), ...f.registrations];
    config.labels = { ...config.labels, ...f.labels };
    config.classes = { ...config.classes, ...f.classes };
    if (f.showErrors) config.showErrors = f.showErrors;
  }
  for (const id of Object.keys(config.widgets)) {
    if (!config.registrations.some((r) => r.id === id))
      config.registrations = [...config.registrations, { id, test: { widget: id, rank: 10 } }];
  }
  return config;
}

export function mergeFeatures(features: readonly FormspecFeature[], builtIn: Readonly<Record<string, WidgetEntry>> = {}): FormspecConfig {
  return applyFeatures(defaultConfig(builtIn), features);
}

export const FORMSPEC_CONFIG = new InjectionToken<FormspecConfig>('FORMSPEC_CONFIG', {
  providedIn: 'root',
  factory: () => mergeFeatures(inject(FORMSPEC_FEATURES, { optional: true }) ?? [], inject(BUILT_IN_WIDGETS)),
});

/**
 * Configures formspec for the injector it is provided in — the application or a lazy route. A route's configuration
 * starts from its parent's and layers the route's features on top, so `provideFormspecDaisyUi()` on a lazy route
 * applies there only.
 */
export function provideFormspec(feature: FormspecFeature = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: FORMSPEC_FEATURES, useValue: feature, multi: true },
    {
      provide: FORMSPEC_CONFIG,
      useFactory: () =>
        applyFeatures(
          inject(FORMSPEC_CONFIG, { skipSelf: true, optional: true }) ?? defaultConfig(inject(BUILT_IN_WIDGETS)),
          inject(FORMSPEC_FEATURES),
        ),
    },
  ]);
}

export function formatLabel(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}
