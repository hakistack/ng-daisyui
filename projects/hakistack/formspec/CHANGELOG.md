# Changelog

All notable changes to `@hakistack/formspec`. The package follows semantic versioning; before 1.0, minor versions
may break the API and say so here.

## 0.1.0 — unreleased

First version: the framework-agnostic engine (milestones 1–2).

### Added

- Contracts: JSON Schema 2020-12 data schema with `x-computed`, `x-rules` and free `x-*` annotations; JSON
  Forms-compatible UI schema with `rules`, `id`, `hiddenValues`, `widget`, `variant` extensions; `FormManifest` type.
- `compileForm`: schema index (`$ref`, `$anchor`, embedded `$id`, registered resources, remote refs blocked),
  template nodes with wildcards, recursion cut, conditional branches, dependency DAG with cycle detection, row
  binding, generated default UI schema, resource limits, regex safety checks.
- Expression language v1 (21 operations, selectors with `path` / `where` / `filter`, plugin operations) with a
  portable conformance corpus shared with the Rust implementation.
- `FormSession` / `createFormSession` / `createFormSessionSync`: validated writes, transactions, array operations,
  computed values, UI rules (schema and expression conditions, AND/OR), conditional requirements, `x-rules`,
  hidden-value policies, output policies, dirty/touched, reset, snapshot/restore, subscriptions, disposal,
  explicit engine selection.
- Validator port (`SchemaValidatorFactory`) with the `@cfworker/json-schema` adapter; `format` as annotation by
  default, opt-in assertion.
- Official JSON-Schema-Test-Suite runner (pinned) with a known-failure list; benchmarks (`bench/`).
- Metaschema keyword shape checks before any schema is used (`checkSchemaShape`).
- Headless render tree (`renderTree`, `renderElement`) and widget registry (`createWidgetRegistry`, `DEFAULT_WIDGETS`).
- Walk / wizard model (`createWalk`, `FormWalk`).
- Builder core (`createBuilder`, commands with exact inverses, `findReferences`, `DEFAULT_PALETTE`).
- Versioning: `validateManifest`, `publishContract`, `verifyContract`, `diffContracts`, `migrateData`, `migrateSnapshot`,
  contract registry, `toOpenApi` / `fromOpenApi`.
- Example contracts and an end-to-end spec; TS ↔ Rust differential test; fuzz-style robustness tests.
- Async checks: `x-checks`, `FormspecPlugin.checks`, `runChecks`, `validateAsync`, `checkStatus`; `ControlRender.checking`.
- Sessions of the same plan share their compiled validator (3,000 fields: open 15.8 → 4.4 ms, heap 1,675 → 676 KB).
