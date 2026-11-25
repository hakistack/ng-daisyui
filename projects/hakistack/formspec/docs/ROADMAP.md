# Roadmap

Status legend: ✅ done with tests · 🟡 partial · ⬜ not started. "Done" means demonstrable and tested, not "has
interfaces". Numbers below come from `npm run test:formspec`, `npm run test:formspec-angular`, `cargo test` and the
scripts named in each line.

## Milestone 1 — Architecture & extraction ✅

- ✅ Audit with evidence (REPOSITORY_AUDIT.md), alternatives with verified licenses
- ✅ Products in the monorepo (ADR-0011): `formspec` (tsc) and `formspec-angular` (ng-packagr) in `products.mjs`,
  `build/test/typecheck/validate/bench/test:consumer/test:conformance/test:parity/publish` scripts, path aliases
- ✅ Boundaries: core declares only `@cfworker/json-schema`; no DOM types; Node-environment tests; clean installs
  without Angular/ng-daisyui (core) and without ng-daisyui/@angular/forms (adapter)
- ✅ CI job `formspec` (selective, part of `ci-ok`)

## Milestone 2 — Production-grade engine ✅

- ✅ Plan compiler: `$ref`/`$anchor`/`$id`, recursion cut, templates, conditional nodes, limits, metaschema keyword
  shape checks (0 false positives on the 464 official suite schemas)
- ✅ Expression language; shared corpus (83 + 12 cases) green in TS and Rust; differential test TS ↔ Rust on 80,000
  random expressions (3 seeds) green
- ✅ Dependency DAG, cycle detection, row binding, single-pass propagation
- ✅ Session: writes, transactions, arrays, dirty/touched, reset, snapshot/restore, subscriptions, disposal
- ✅ Validation port + cfworker adapter; official suite runner (97.5 % required, known gaps listed)
- ✅ Conditional requirements, `x-rules`, UI rules, hidden-value and output policies
- ✅ Security: pointer guards, proto stripping, remote-ref blocking, regex checks, size limits; fuzz-style robustness
  tests (20,000 random expressions + 3,000 random schemas in TS, 40,000 in Rust) — never an exception, only diagnostics
- ✅ Benchmarks TS (50–3,000 fields) and TS vs WASM; decision recorded (WASM_STRATEGY.md)
- 🟡 Rust: expression parity done; a Rust session kernel is deliberately not built (measured slower; see WASM_STRATEGY.md)
- ⬜ Subtree / incremental validation (full validation measured at 2.2 ms for 3,000 filled fields; revisit if a real form needs it)

## Milestone 3 — Headless renderer ✅

- ✅ `renderTree` / `renderElement`: semantic tree (layouts, groups, categorizations, categories, labels, controls,
  arrays with items, safe placeholders for unresolved scopes)
- ✅ Widget registry: declarative ranked testers, resolution explicit widget → type+format → type → `json`,
  `UNKNOWN_WIDGET` diagnostics with safe fallback

## Milestone 4 — Angular & ng-daisyui ✅

- ✅ `@hakistack/formspec-angular`: `FormspecSessionRef` (signals), `injectFormspecSession`, `<fs-form>`, `<fs-wizard>`,
  `provideFormspec` (eager/lazy widgets, labels, classes, error policy), accessible native widgets
- ✅ `/forms`: `bindFormControl`, `formspecValidator`, `[fsBind]` (two-way, no loops)
- ✅ `/daisyui`: `provideFormspecDaisyUi` (daisyUI classes, `hk-select`, `hk-datepicker`) and `fromDynamicFormConfig`
  (hk-dynamic-form → contract, with diagnostics for everything not convertible)
- ✅ Consumer app from tarballs (`npm run test:consumer:formspec-angular`): builds and **prerenders on the server**
  (`@angular/ssr` + `@angular/platform-server`, installed in the consumer only) with client hydration; the server HTML
  must contain the controls, the seeded value, the engine's computed value and hydration annotations. Checked once in
  Chromium as well: the hydrated page logs no errors and recomputes on input. 114.8 kB gzip initial JS with router +
  hydration (77 kB without them)

## Milestone 5 — Visual builder ✅

- ✅ Core (`src/builder`): immutable documents, serializable commands with exact inverses, transactions, undo/redo,
  reference-safe rename, refuse/cascade delete with dependency report, code mode via `importText`, palette
- ✅ `@hakistack/formspec-angular/builder`: `<fs-builder>` — palette (click or drag), canvas (drag & drop, keyboard
  reorder), inspector (data, constraints, computed expression, widget, label, help, visual rule editor, "used by"),
  code mode on the same document, live form/wizard preview with carried simulation data, diagnostics, export/publish events
- ✅ Visual expression editor (`<fs-expression-editor>`): edits the expression AST for computed values and rule
  conditions, live compile diagnostics, JSON fallback per node
- ⬜ Version diff viewer in the builder UI (the diff itself is `diffContracts`)

## Milestone 6 — Wizard & workflows ✅

- ✅ `FormWalk` / `createWalk` (core) and `<fs-wizard>`: guided/free navigation on the same session, conditional
  steps via rules, priority ordering, step status, progress, review summary, resumable state

## Milestone 7 — Enterprise readiness 🟡

- ✅ `validateManifest`, `publishContract` / `verifyContract` (SHA-256 integrity), `diffContracts` (breaking-change
  classification, declared renames), `migrateData` / `migrateSnapshot` (strict/lenient, reports), contract registry
  (`createContractRegistry`, `createMemoryRegistry`: immutable published versions), OpenAPI 3.1 `toOpenApi` / `fromOpenApi`
- ✅ Example contracts: contact, onboarding, NSPIRE-inspired inspection v1/v2 (400+ locations), tested end to end
- ✅ Docs site: section `formspec` (12 EN/ES articles) and the Formspec Lab at `/formspec/lab` (contracts loaded over HTTP,
  form ↔ wizard on one session, inspector, v1→v2 diff and migration)
- ✅ API reference pages: `/api/formspec` (227 core + 42 Angular symbols, entry point per symbol), manifests lazy-loaded
- ✅ Browser benchmarks: `npm run bench:formspec:browser` runs the shared suite (`bench/suite.mjs`) with Playwright in
  every installed browser (Chromium, Firefox, WebKit); Chromium measured (PERFORMANCE.md, `bench/results/browser-*.json`),
  Firefox/WebKit and mobile not measured yet
- ✅ Async checks: `x-checks` in the contract, `FormspecPlugin.checks`, `runChecks` / `validateAsync` / `checkStatus`
  (cached by argument values, deduplicated, timeouts, fail-closed by default, abortable); Angular runs a field's checks on
  blur, all of them before `submitted`, a step's before the wizard advances
