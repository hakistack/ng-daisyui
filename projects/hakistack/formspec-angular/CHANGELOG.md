# Changelog

## 0.1.0 — unreleased

### Added

- `FormspecSessionRef` / `injectFormspecSession`: signal projection of a formspec session (single source of truth).
- `<fs-form>` (semantic, accessible renderer over the formspec render tree: layouts, groups, tabs / stepper /
  accordion / sections, arrays with add / remove / reorder, lazy widgets) and `<fs-wizard>` (guided walk on the same
  session, conditional steps, review, submit).
- `provideFormspec`: widgets (eager or lazy), labels, CSS classes, error display policy.
- `/forms`: `bindFormControl`, `formspecValidator`, `[fsBind]`.
- `/daisyui`: `provideFormspecDaisyUi` with daisyUI classes, `hk-select` and `hk-datepicker`; `fromDynamicFormConfig`.
- `/builder`: `<fs-builder>` and `<fs-expression-editor>` (visual editor for computed values and rule conditions).
- `provideFormspec` works on lazy routes (a route layers its features over its parent's configuration).
- Async checks: run on blur for the field, all before `submitted`, a step's before the wizard advances; "Checking…" status.
