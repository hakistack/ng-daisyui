# formspec architecture

formspec is a schema-driven forms platform. **The contract is the source of truth**: a JSON Schema 2020-12 data
schema, a UI schema and a manifest. Applications do not hand-code rules, calculations or presentation decisions of
a particular form.

## 1. Layers

```
contracts (JSON)           data schema · UI schema · manifest            no code, versionable, diffable
      │
compile (pure, sync)       FormPlan: template nodes, derivations, DAG    once per contract, cached by hash
      │
session (sync, headless)   canonical data · derived state · validation   one per form instance
      │                     ├─ expression engine  (TS today; Rust parity crate)
      │                     └─ validator port      (cfworker default)
      │
render model               renderTree: semantic tree + widget registry      FormWalk: wizard over the same session
      │
builder core               commands · undo/redo · reference-safe edits     versioning: diff · migrate · registry · OpenAPI
      │
adapters                   @hakistack/formspec-angular (signals, <fs-form>, <fs-wizard>, <fs-builder>, /forms, /daisyui)
```

Everything above "adapters" is framework-agnostic TypeScript compiled with `lib: ["ES2022"]` and **no DOM types**:
the only host globals are `URL`, `TextEncoder` and `crypto.subtle` (declared in `src/runtime.d.ts`). The test
runner uses `environment: 'node'`, and `npm run test:consumer:formspec` installs the packed tarball into a clean
Node project and asserts that no Angular, ng-daisyui, Tailwind, daisyUI or RxJS package is present.

## 2. Packages

| Package | Status | Depends on | Notes |
|---|---|---|---|
| `@hakistack/formspec` | 0.1.0, unreleased | `@cfworker/json-schema` | contracts, compiler, expressions, session, validation port, output, security, render tree, walk, builder core, versioning |
| `@hakistack/formspec-angular` | 0.1.0, unreleased | `@hakistack/formspec`, `@angular/core`, `@angular/common` | signals bridge, `<fs-form>`, `<fs-wizard>`, native widgets |
| `…/formspec-angular/forms` | entry point | + `@angular/forms` (optional peer) | Reactive Forms bridge |
| `…/formspec-angular/daisyui` | entry point | + `@hakistack/ng-daisyui` (optional peer) | daisyUI classes, `hk-select`, `hk-datepicker`, `fromDynamicFormConfig` |
| `…/formspec-angular/builder` | entry point | adapter | `<fs-builder>` visual builder |
| Rust `formspec-core` (private crate) | implemented | `serde_json` | expression language; same corpus as TS |
| Rust `formspec-wasm` (private crate) | measurement harness | `formspec-core`, `wasm-bindgen` | ABI v1; not shipped, see WASM_STRATEGY.md |

Consolidation over fragmentation: the proposed `core / validation / computed / renderer / builder` split would
create five packages that always version together. They are modules of one package (`src/expr`, `src/plan`,
`src/session`, `src/validation`) with one public entry point. Split only when a module gains its own dependency
set (e.g. a builder with an editor dependency) or its own release cadence.

## 3. Where it lives — ADR-0011

formspec is a product of the Hakistack monorepo (`projects/hakistack/formspec`, crates in `hakistack-engine/`),
registered in `scripts/workspace/products.mjs` as kind `npm-ts-library`. Rationale and alternatives:
`docs/architecture/adr/0011-formspec-product-and-rust-sharing.md`. Short version:

- ADR-0001 already rejects splitting repositories while the toolchain, CI and docs site are shared; formspec is
  isolated by the same enforced boundaries (ADR-0005) that keep `@hakistack/i18n` independent.
- Rust sharing uses **option C** (one Cargo workspace, path dependencies): no circular dependency, one lockfile,
  `cargo test --workspace` covers every engine; publishing a crate stays possible because `formspec-core` depends
  only on `serde_json`.

## 4. State ownership

The session owns canonical data. Everything else is a projection:

- **Canonical data**: sparse JSON, frozen, structurally shared. Reads hand out the frozen values; nothing internal
  is mutable from outside.
- **Derived state**: computed values (written into canonical data, read-only to callers), rule results,
  conditional requirements, assertion results. Recomputed by the session only.
- **Presentation state**: visible / enabled / read-only per field instance, computed on read from rule results.
- **Validation**: computed on demand, cached per data version.

Adapters subscribe (`session.subscribe`) and read; they write only through `setValue` / `patch` / `transaction` /
item operations. An Angular `FormControl` bridge, when present, mirrors the session — it never owns state, so there
is one source of truth and no emission loops.

## 5. Security posture

Schemas, UI schemas and data are untrusted. No code in contracts (expressions are a JSON AST, never evaluated as
JS); prototype keys are dropped on ingest and rejected in pointers; remote `$ref` resolves only against registered
resources; regex patterns are length-limited and checked for catastrophic backtracking; size, depth, `$ref` chain
and expression limits are enforced (`DEFAULT_LIMITS`); plugins are code the application registers explicitly — a
contract can name a plugin but never load one. Browser validation is a UX feature, not a security boundary: the
same contract must be validated on the server (formspec runs in Node; `formspec-core` evaluates the same
expressions in Rust).

## 6. Documents

REPOSITORY_AUDIT · ENGINE_DESIGN · SCHEMA_CONTRACT · WASM_STRATEGY · PERFORMANCE · COMPATIBILITY · PLUGIN_API ·
BUILDER_DESIGN · ROADMAP (all in this folder).
