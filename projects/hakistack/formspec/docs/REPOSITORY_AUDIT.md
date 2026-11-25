# Repository audit — forms in the Hakistack monorepo (2026-11-18)

Scope: everything formspec could reuse, extract, replace or must stay compatible with. Every claim below was
checked in code and tests, not in READMEs. Status: **IMPLEMENTED** (code + tests), **PARTIAL**, **DECLARED** (types
exist, nothing reads them), **PLANNED** (docs only), **ABSENT**.

Paths: `UI` = `projects/hakistack/ng-daisyui/src/lib`, `DF` = `UI/components/dynamic-form`, `ENG` = `hakistack-engine/crates`.

## 1. What exists

### 1.1 Rust: `form-engine` + `engine-core` + `engine-wasm`

| Capability | Status | Evidence |
|---|---|---|
| Flat-key condition kernel: `equals`, `notEquals`, `contains` (strings), `greaterThan` / `lessThan` (numbers), `in`, `notIn`, `function` (JS callback by id) | IMPLEMENTED | `ENG/form-engine/src/condition.rs` (8 unit tests) |
| Inverse dependency index (source field → rules), incremental recompute | IMPLEMENTED | `ENG/form-engine/src/schema.rs` `FormSchema::new`, `engine.rs` `recompute_affected_by` |
| Visible / required / disabled as bitsets, packed `(kind, field, payload)` events | IMPLEMENTED | `state.rs`, `event.rs` (`EventKind` tags 0–3) |
| WASM boundary `WasmFormEngine` (ingest / set_value / set_values / recompute_all / predicates) | IMPLEMENTED | `ENG/engine-wasm/src/lib.rs:493-600` |
| Validator pipeline in Rust (README Phase 3), value diff (Phase 4), async validators (Phase 5) | PLANNED | `engine.rs:14`, `event.rs:20` ("Phase 3 — not yet implemented") |
| Nested objects, arrays, JSON Pointers, computed values | ABSENT | `FieldDef` is a flat list keyed by name |
| Benchmarks for the README §8 targets ("JS today 3–8 ms") | ABSENT | no `benches/`; the numbers are targets, not measurements |
| `provideFormEngine({ mode })` (README §12) | ABSENT | no such symbol in the repository |

Baseline run: `cargo test -p form-engine -p engine-core` → 44 tests pass.

### 1.2 TypeScript: `hk-dynamic-form` and its engine adapter

| Capability | Status | Evidence |
|---|---|---|
| 20 field types | IMPLEMENTED | `DF/dynamic-form.types.ts:64-84`; the declarative map supports 8 (`dynamic-form.schema.ts:36`) |
| Layouts vertical / horizontal / grid, responsive `colSpan`, `width`, `group`, `order` | IMPLEMENTED | `DF/dynamic-form.component.ts:326-343,795-810`, `dynamic-form.utils.ts:155-191` |
| Wizard (`step.create` / `step.review`, navigation, review summary) | IMPLEMENTED | `DF/dynamic-form.helpers.ts:812-851`, component `:533-648` |
| Conditional steps | ABSENT | `FormStep` has no condition |
| showWhen / hideWhen / requiredWhen / disabledWhen (AND only, no OR) | IMPLEMENTED | `DF/condition-engine.ts:59-100` |
| Hidden field semantics | IMPLEMENTED | hidden ⇒ control **disabled** ⇒ dropped from `form.value` and validity, value kept in `getRawValue()` (component `:372-408`, spec `:567,:590`) |
| Dependent options (`optionsFrom`, clears target on change) | IMPLEMENTED | component `:1534-1590` |
| Sync validators (Angular), cross-field `validate(values)` | IMPLEMENTED | `dynamic-form.utils.ts:270-299`, component `:315-320,480-490` |
| Async validation; `validateOnChange` / `validateOnBlur`; `StepValidationResult` | DECLARED / PLANNED | types `:503-505,:566`, never read |
| Auto-save drafts (`FormStateService`: API or localStorage) | IMPLEMENTED, untested service | `UI/services/form-state.service.ts`; no spec |
| Computed / derived fields | ABSENT | — |
| Nested objects, arrays (FormArray) | ABSENT | one flat `FormGroup` (`dynamic-form.utils.ts:115-130`) |
| JSON-serializable config | NO | functions, Signals, `ValidatorFn[]`, `RegExp`, Observables, Dates in config (`types.ts:100,160,190,196,242`) |
| State ownership | Angular `FormGroup` | the WASM engine only mirrors values for condition evaluation |

Tests (counted `it(`): component ≈264, helpers 20, condition-engine 16, form-engine parity 13 + 3 tables, schema-builder 12.

### 1.3 A defect found during the audit

`parseCondition` (`DF/dynamic-form.helpers.ts:354-363`) turns `false`, `() => boolean` and Signal shorthands into
`{ field: '__predicate__', operator: 'function' }`. `buildSchema` (`UI/services/form-engine/schema-builder.ts`)
throws on that unknown field, and `createEngineHandle` (component `:1243-1250`) swallows the error. **Every form
that uses those shorthands silently runs on the TypeScript path, with nothing reported.** Not fixed here: those
files have uncommitted work from another session. formspec avoids the class of bug by recording the engine and the
reason (`session.engine`) and by failing loudly when `engine: 'wasm'` cannot be honored.

## 2. Reuse decisions

| Asset | Decision | Why |
|---|---|---|
| `engine-core` (bitset, arena, fold) | Reuse later, from `formspec-core`, for dense per-node state once a Rust session exists | Already shared by every engine crate; no reason to duplicate |
| `form-engine` operator semantics | **Preserved as a subset** of the formspec `compare` operator | `==`, `!=`, `contains`, `<`, `>`, `in`, `notIn` keep their type-mismatch-is-false behavior (`notIn` on a non-array is `false`, corpus case "legacy hk-dynamic-form semantics") so legacy conditions translate 1:1 |
| `form-engine` crate itself | **Keep as is** for `hk-dynamic-form`; do not grow it into formspec | It is a flat-key kernel with a JS-callback bridge; formspec needs JSON Pointers, templates, computed values and no callbacks. Forcing both shapes into one crate would couple two release cycles. Convergence path in COMPATIBILITY.md |
| `engine-wasm` umbrella | Not reused for formspec | It is ng-daisyui's private bundle (inlined base64 inside ng-daisyui). formspec must ship without ng-daisyui → own crate `formspec-wasm` |
| Packed event protocol | Idea reused | formspec `SessionChange` events carry changed pointers once per transaction |
| `normalizeConditionValue` value model (`undefined → null`, Date → timestamp) | Partly reused | `undefined → null` everywhere; Dates are not JSON, so formspec stores ISO strings (ordering by code point works for ISO 8601) |
| Wire schema / `buildSchema` | Not reused | it encodes functions by id; formspec contracts contain no code |
| Monorepo infra (products.mjs, boundaries, validate-package, consumer smoke, independent versioning) | Reused | formspec is registered as product `formspec` |

## 3. Alternatives (verified 2026-11-18 against repositories and registries)

| Project | License | What we take | What we avoid |
|---|---|---|---|
| JSON Forms 3.8 | MIT | UI schema vocabulary (`Control`, layouts, `Group`, `Categorization`/`Category`, `Label`, `scope`, `rule` effects incl. `READONLY`/`WRITABLE`, schema-based + `AND`/`OR` conditions), ranked renderer registry idea | bundling AJV (needs CSP `unsafe-eval`), `failWhenUndefined: false` default, non-serializable `validate` conditions |
| rjsf 6.11 | Apache-2.0 | pluggable validator port (they ship ajv8, cfworker, ata) | UI schema keyed by data shape (hard to reorder/regroup) |
| Formily 2.3 | MIT | dependency-graph reactions concept | `{{expr}}` compiled with `new Function` + `with`; project is dormant |
| Form.io 5.7 | renderer/builder MIT, server OSL-3.0, premium commercial | builder UX reference | JS-string `calculateValue` / `customConditional` (eval), non-JSON-Schema format |
| SurveyJS 3.2 | library MIT, **Creator commercial** | own safe expression parser, `visibleIf/enableIf/requiredIf`, calculated values, pages | the builder license |
| Uniforms 4 | MIT | schema "bridges" | React-only, no rules engine |
| ngx-formly 11.3 | MIT | CSP-safe expression parser, signal models | `FormGroup` as the state owner; v11 needs `@angular/forms >= 22` |

JSON Schema validators: AJV 8.20 (Bowtie 2020-12 80%, code generation), **@cfworker/json-schema 4.1.6** (MIT, no
code generation, 6.6 KB gzip, 0 deps), @hyperjump/json-schema 1.18 (99%, async API), ata-validator 1.64 (100%,
very young single-maintainer project). Rust: `jsonschema` 0.61 (MIT, 100%, fancy-regex by default), `boon` 0.6
(MIT/Apache, 100%, linear-time `regex` only).

**Chosen:** cfworker as the default TypeScript validator behind the `SchemaValidatorFactory` port. Measured through
formspec's adapter against the official suite (pinned `Test-JSON-Schema-Acceptance-1.041`): **1268/1300 required
tests (97.5 %)**, optional 153/160, optional formats 786/910 (asserted). Known gaps are listed in
`conformance/json-schema-known-failures.json` (mostly `$dynamicRef`, metaschema validation, IDN/IRI formats).
formspec therefore does **not** claim full 2020-12 compliance.

Essential vs differentiator vs unnecessary:

- Essential: JSON Schema data contract, UI schema, safe rules, arrays, validation, wizard over one state.
- Differentiators: declarative computed values with a static dependency DAG and row binding; annotation selectors
  (`where`) that stay generic; identical Rust/TS expression semantics proven by one corpus; framework-agnostic
  session with snapshot/restore; explicit hidden-value and output policies.
- Unnecessary (rejected): string expressions with a parser grammar (JSON AST is enough and diffable), runtime
  code in schemas, a Redux-style store, per-keystroke async work, three half-done framework adapters.
