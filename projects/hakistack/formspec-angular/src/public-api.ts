/*
 * Public API of @hakistack/formspec-angular (main entry). Depends only on @angular/core, @angular/common and
 * @hakistack/formspec. Reactive Forms interop: '@hakistack/formspec-angular/forms'. ng-daisyui widgets:
 * '@hakistack/formspec-angular/daisyui'.
 */
export {
  applyFeatures,
  BUILT_IN_WIDGETS,
  DEFAULT_LABELS,
  FORMSPEC_CONFIG,
  FORMSPEC_FEATURES,
  formatLabel,
  mergeFeatures,
  provideFormspec,
  type FormspecClasses,
  type FormspecConfig,
  type FormspecFeature,
  type FormspecLabels,
  type WidgetEntry,
} from './lib/config';
export { FormspecSessionRef, injectFormspecSession, type FormspecSessionOptions } from './lib/session-ref';
export { FsArrayComponent, FsFormComponent, FsNodeComponent, FsWidgetOutletComponent, type FormspecSubmitEvent } from './lib/renderer';
export { FsWizardComponent } from './lib/wizard';
export { FsNativeWidgetComponent } from './lib/widgets/native-widget.component';
export { domId, fromInputValue, inputType, optionIndex, optionValue, showIssues, toInputValue } from './lib/widgets/codec';
