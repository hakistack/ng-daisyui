# Schema contract (formspec extensions v1)

A form contract is three JSON documents: a **data schema** (JSON Schema 2020-12), an optional **UI schema** and a
**manifest**. Contracts contain no executable code.

## 1. Data schema

- Dialect: JSON Schema **2020-12**. `$schema` may be omitted; any other dialect is rejected (`UNSUPPORTED_FEATURE`).
- Standard keywords keep their standard meaning; validation is delegated to the validator port.
- `format` is an **annotation** by default (2020-12 semantics). Assertion is opt-in per session:
  `formats: { mode: 'assert', formats: ['email', 'date'] }`.
- `$ref` resolves within the document, its embedded `$id` resources, and resources registered with `resources`.
  Nothing is fetched. `$dynamicRef` is supported by the default validator with known gaps (below).
- Patterns must compile with the `u` flag, are limited to `maxPatternLength`, and are rejected when they look
  catastrophic (`UNSAFE_PATTERN`) unless the schema is explicitly trusted (`trust.allowSuspiciousPatterns`).

### Measured compliance of the default validator

Official JSON-Schema-Test-Suite, tag `Test-JSON-Schema-Acceptance-1.041` (commit `245a45a`), run through formspec's
adapter (`npm run test:conformance:formspec`): required **1268/1300 (97.5 %)**, optional 153/160, optional formats
786/910 with assertion on. Gaps: `$dynamicRef` (20), metaschema validation via `$schema` (2), some remote/`$id`
edge cases, `unevaluated*` with dynamic refs (2), `$vocabulary` (1), IDN/IRI formats. The exact list is
`conformance/json-schema-known-failures.json`; CI fails on any change in either direction.

### Extension keywords (ignored by standard validators)

| Keyword | Where | Meaning |
|---|---|---|
| `x-computed` | any location | Expression whose result is the location's value. Implies read-only; writes are rejected with `COMPUTED_FIELD`. A `null` result removes the value unless the type allows `null`. |
| `x-rules` | object schemas | `[{ id, assert, message, path?, when? }]`. When `when` is truthy (or absent) and `assert` is falsy, a validation issue with keyword `x-rules` is reported at `path` (relative JSON Pointer from the object, default `0`). Rules add constraints; they never relax JSON Schema. |
| `x-checks` | object schemas | `[{ id, use, args?, message, path?, when?, timeoutMs?, onError? }]`. Asynchronous checks implemented by a registered plugin (`use`); `args` are expressions. They run only on demand (`runChecks` / `validateAsync`), never on writes; a failing (or, by default, erroring) check reports an `x-checks` issue at `path`. |
| `x-<anything>` | any location | Free annotation. Selectable by expressions with `{ "where": { … } }`. |

Recommended practice: express data validity in JSON Schema (`required`, `if/then/else`, `dependentRequired`, …) so
any compliant validator agrees; use `x-rules` only for what JSON Schema cannot express (cross-field comparisons).

## 2. Expressions (normative)

JSON values only. A scalar (`null`, boolean, number, string) is a **literal** — strings are never references. An
object has **exactly one key**, the operation. Arrays are not expressions (use `{ "literal": [...] }`).

**Value model.** JSON values; a missing value reads as `null`. Numbers are IEEE-754 doubles. Truthiness: `null`,
`false`, `0`, `NaN`, `""` and `[]` are false; everything else is true.

**References.** `{ "ref": "/a/b" }` — absolute JSON Pointer from the document root.
`{ "ref": "1/price" }` — relative JSON Pointer from the owner location (`0` is the owner itself; climbing above the
root reads `null`). Wildcards are not allowed in `ref`. Segments `__proto__`, `prototype`, `constructor` are rejected.

**Selectors** (in aggregate operations): `{ "path": "/items/*/total" }` selects matching locations (`*` = every
array item / additional property); `{ "where": { "x-inspection": { "severity": "major" } } }` selects every location
whose schema deep-contains the given keywords, optionally limited to the subtree at `path`, excluding the owner.
`filter` is an expression evaluated with each selected location as base (`{ "ref": "0" }` is the selected value).
Selectors cannot appear inside a `filter`.

| Operation | Form | Result |
|---|---|---|
| `literal` | `{ "literal": any }` | the value |
| `count` | `[expr…]` or selector | number of values that are not `null`/`false` (with `filter`: number of truthy filters) |
| `sum` | `[expr…]` or selector | sum of numbers; `null` skipped; other types reported (`TYPE_MISMATCH`) and skipped; empty → `0` |
| `min` / `max` / `average` | same | as `sum`; empty → `null` |
| `all` / `any` | same | truthiness (or `filter`); empty → `true` / `false` |
| `not` | `{ "not": expr }` | negated truthiness |
| `compare` | `[left, op, right]` | `==` / `!=` JSON equality (numbers by value, objects by key set); `<` `<=` `>` `>=` numbers or strings by Unicode code point, otherwise `false`; `in` / `notIn` need an array on the right (else `false`); `contains` string-in-string or element-in-array |
| `lookup` | `{ table, keys: [expr…], default? }` | walks `table` by each key (object: key as string — numbers use ECMAScript formatting; array: integer index); own properties only; missing → `default` or `null` |
| `cases` | `[{when, then}…, {else}?]` | first truthy `when`; else `else` or `null` |
| `concat` | `[expr…]` | text; `null` → `""`; numbers with ECMAScript `Number#toString`; booleans `true`/`false`; arrays/objects reported, `""` |
| `coalesce` | `[expr…]` | first non-`null` |
| `add` / `mul` | `[expr…]` | numbers only; any `null` → `null`; other types reported → `null`; empty → `0` / `1` |
| `sub` / `div` | `[a, b]` | as above; `div` by `0` reports `DIVISION_BY_ZERO` → `null` |
| `round` | `[value]` / `[value, digits]` | half away from zero, `digits` a literal integer 0–15, computed as `sign(x)·floor(|x|·10^d + 0.5)/10^d` (so `1.005` rounds to `1.00`, the IEEE-754 truth) |
| `x:<name>` | `[expr…]` | registered plugin operation (PLUGIN_API.md); unregistered names are compile errors |

Any non-finite result is reported and becomes `null`. These semantics are pinned by
`conformance/expressions.json` (83 evaluation cases + 12 rejection cases), run by the TypeScript engine (Vitest) and
the Rust engine (`cargo test -p formspec-core`).

## 3. UI schema

Vocabulary from JSON Forms: `Control` (`scope`, `label: string | boolean | { text, show }`), `VerticalLayout`,
`HorizontalLayout`, `Group`, `Categorization` (elements: `Category` | `Categorization`), `Category`, `Label`
(`text`). Every element may carry `rule`, `options`, `i18n`.

- `scope`: JSON Forms schema scope (`#/properties/a/items/properties/b`) or, as a formspec convenience, a data
  pointer (`/a/0/b`). Inside an array control's `options.detail`, scopes are relative to the item.
- `rule`: `{ effect, condition }`, effects `SHOW HIDE ENABLE DISABLE READONLY WRITABLE`. Conditions:
  `{ scope, schema, failWhenUndefined? }` (validator; **formspec default `failWhenUndefined: true`**),
  `{ expr }` (formspec expression; absolute refs are document-absolute, relative refs start at the element's data
  context), `{ type: 'AND' | 'OR', conditions }`.
- formspec extensions: `rules: UiRule[]` (several rules per element), `id` (stable element id for builders),
  `options.hiddenValues: keep | clear | exclude` (inherited), `options.widget` (semantic widget id resolved by the
  adapter), `options.tone` / `layout` / `placeholder` / `help` / `icon` / `priority`, `options.variant` on
  `Categorization`: `tabs | stepper | accordion | sections` (the wizard uses the same categories).
- No CSS classes, no framework or theme names in the UI schema. Adapters map semantics to their widgets.

## 4. Manifest

```json
{
  "formspec": "1",
  "id": "acme.onboarding",
  "version": "3.2.0",
  "status": "published",
  "schema": { "…": "…" },
  "uiSchema": { "…": "…" },
  "extensions": "1",
  "engine": { "formspec": ">=0.1 <1" },
  "plugins": [{ "name": "geo", "version": "^1", "required": false }],
  "locales": { "es": { "name.label": "Nombre" } },
  "operations": { "submit": "createOnboarding", "draft": "saveOnboardingDraft" },
  "migratesFrom": { "version": "3.1.0", "operations": [{ "op": "rename", "from": "/phone", "to": "/contact/phone" }] },
  "integrity": { "algorithm": "sha-256", "digest": "…" }
}
```

`version` is the form's semantic version, unrelated to the JSON Schema dialect. Published versions are immutable;
`integrity` is SHA-256 over the canonical serialization (sorted keys) of the manifest without `integrity`.
`validateManifest`, `publishContract` / `verifyContract`, `diffContracts`, `migrateData` / `migrateSnapshot`, the
registry (`createContractRegistry`, `createMemoryRegistry`; deprecating a version re-seals its integrity because the
digest covers `status`) and `toOpenApi` / `fromOpenApi` implement this section (`src/versioning`).
