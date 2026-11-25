# Compatibility and migration from `hk-dynamic-form`

`hk-dynamic-form` and its public API (`createForm`, `field.*`, `step`, `FormController`, `FormConfig`,
`FormEngineService`, … — full list in REPOSITORY_AUDIT.md §1.2) are **unchanged** by formspec. Nothing in
ng-daisyui imports formspec, and formspec imports nothing from ng-daisyui.

## Strategy

1. **Coexist** (now). New forms that need nesting, arrays, computed values or server-published contracts use
   formspec; existing forms keep working.
2. **Bridge** (implemented). `fromDynamicFormConfig(config)` in `@hakistack/formspec-angular/daisyui` returns
   `{ schema, uiSchema, diagnostics }` for the serializable subset (fields built with `field.*`, `steps`); everything it
   cannot convert (functions, Signals, Observables, custom validators, `optionsFrom`) is listed, never dropped
   silently. Render the result with `<fs-form>` + `provideFormspecDaisyUi()`.
3. **Converge** (later, opt-in). `hk-dynamic-form` may delegate condition evaluation to a formspec session behind
   its existing API, with its current specs as the parity guard.

## Mapping

| hk-dynamic-form | formspec |
|---|---|
| `field.text('name', 'Name', { required, minLength })` | `properties.name: { type: 'string', title: 'Name', minLength }` + `required: ['name']` |
| `email` / `url` / `date` / `time` / `datetime-local` | `type: 'string'` + `format` (assert with `formats: { mode: 'assert' }`) |
| `number`, `range` | `type: 'number'`, `options.widget: 'range'` |
| `select` / `radio` / `multiselect` with static `choices` | `enum` (or `oneOf` of `const` + `title`), `options.widget`; multiselect = `type: 'array', items.enum, uniqueItems` |
| `checkbox` / `toggle` | `type: 'boolean'`, `options.widget: 'toggle'` |
| `textarea`, `editor`, `color`, `file`, `hidden`, `password`, `tel` | `type: 'string'` + `options.widget` (`file` needs an upload adapter; `hidden` = not in the UI schema) |
| `showWhen: [field, value]` | `rule: { effect: 'SHOW', condition: { expr: { compare: [{ ref: '/field' }, '==', value] } } }` |
| `hideWhen` | `effect: 'HIDE'` |
| `disabledWhen` | `effect: 'DISABLE'` |
| `requiredWhen` | **data contract**: `if/then` with `required` (keeps the server and client in agreement) |
| operators `equals not-equals contains greater-than less-than in not-in` | `compare` `==` `!=` `contains` `>` `<` `in` `notIn` (identical type-mismatch semantics, pinned by corpus) |
| several conditions (AND) | `{ type: 'AND', conditions }` or `{ all: [...] }`; OR now possible |
| `operator: 'function'`, Signal or function shorthands | not convertible: contracts carry no code. Use an expression, or a registered plugin operation |
| hidden field ⇒ disabled ⇒ excluded from `form.value` | `options.hiddenValues: 'exclude'` (value kept, left out of `output()`); validation still applies — model conditional requirement in the schema |
| `validate(values) → { field: message }` | `x-rules` assertions (declarative, also run by servers) |
| `customValidators: ValidatorFn[]`, `RegExp` patterns | `pattern` (string, `u` flag) or plugin; functions are not contract data |
| steps (`step.create`) | `Categorization` + `Category`, `options.variant: 'stepper'` |
| `layout: grid`, `colSpan`, `width` | `HorizontalLayout` / adapter options (`options.colSpan` semantics defined by the Angular adapter, M4) |
| `autoSave` | `session.snapshot()` / `restore()` + the app's storage (or a registry adapter, M7) |
| `optionsFrom` with `loadFn` | not in contract; adapter data source keyed by `options.source` (M4) |

## API guarantees of formspec itself

Pre-1.0: the public surface is `src/index.ts`. Breaking changes are listed in CHANGELOG.md. The expression
language, extension keywords and session snapshot format are versioned (`formspec: '1'`, extensions `"1"`,
`format: 'formspec-session/1'`) independently of the package version.
