# ADR-0011 — formspec is a monorepo product; Rust is shared through the Cargo workspace

**Status:** Accepted (2026-11-18)

## Context
`@hakistack/formspec` is a framework-agnostic schema forms platform that must be installable without ng-daisyui,
Tailwind, daisyUI or Angular. It reuses ideas and possibly code from `hakistack-engine` (`engine-core`,
`form-engine`), and needs its own Rust crates. Three ways to share Rust were considered:
A) extract `form-engine` into a crate with one source of truth used by both; B) publish an independent Rust package
consumed by both; C) keep shared crates in the existing Cargo workspace with path dependencies.

## Decision
- formspec is a product of this repository: `projects/hakistack/formspec`, kind `npm-ts-library` in
  `scripts/workspace/products.mjs`, built with `tsc` (no ng-packagr), versioned and released independently
  (`@hakistack/formspec@x.y.z` tags, ADR-0006). Its only runtime dependency is `@cfworker/json-schema`; the
  boundary check, the artifact validation and a clean-install consumer test enforce that.
- Rust: **option C**. New private crates `formspec-core` (pure Rust, `serde_json` only) and `formspec-wasm`
  (wasm-bindgen boundary) join `hakistack-engine`. `form-engine` stays as `hk-dynamic-form`'s kernel; formspec keeps
  its operator semantics as a subset (proven by the corpus), not its flat-key data model.
- formspec does not use ng-daisyui's `engine-wasm` bundle: shipping formspec must never ship ng-daisyui's WASM.

## Alternatives
- **A (merge into `form-engine`)** — rejected: the two models differ (flat keys + JS callbacks vs JSON Pointer
  templates + pure expressions); one crate would couple `hk-dynamic-form` and formspec releases.
- **B (publish a crate now)** — deferred: no external Rust consumer yet; `formspec-core` depends only on
  `serde_json`, so publishing later is a manifest change.
- **Separate repository** — rejected for now for the reasons of ADR-0001; the boundaries make a later split cheap.

## Consequences
- No circular dependency: formspec ↛ ng-daisyui, ng-daisyui ↛ formspec, `formspec-core` ↛ other engine crates.
- `cargo test --workspace` and `lint:engine` cover formspec crates; the expression corpus lives with the TS package
  and is read by the Rust tests.
- A future Angular adapter and the ng-daisyui widget add-on become separate packages depending on formspec.
