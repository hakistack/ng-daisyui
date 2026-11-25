# AGENTS.md — @hakistack/formspec

Guidance for coding agents working in `projects/hakistack/formspec` and `hakistack-engine/crates/formspec-*`.

## Commands

```bash
npm run test:formspec              # Vitest, Node environment (unit + expression corpus)
npm run typecheck:formspec         # tsc, lib ES2022, no DOM types
npm run build:formspec             # tsc → dist/hakistack/formspec (per-file ESM + .d.ts)
npm run validate:formspec          # artifact checks (after build)
npm run test:consumer:formspec     # pack + clean install + run in plain Node (after build)
npm run test:conformance:formspec  # official JSON Schema suite vs known failures (after build; fetches the suite)
npm run bench:formspec             # TS benchmark (50–3,000 fields)
cargo test --manifest-path hakistack-engine/Cargo.toml -p formspec-core   # Rust parity on the same corpus
npm run test:parity:formspec       # TS ↔ Rust differential test (random expressions; builds the WASM harness)
npm run test:formspec-angular      # Angular adapter (TestBed) incl. /forms, /daisyui, /builder
npm run build:formspec-angular     # needs build:formspec (and build:ui for the daisyui entry)
npm run lint:boundaries            # formspec may import only @cfworker/json-schema
```

## Invariants — do not break

1. **No framework, DOM or ng-daisyui in `src/`.** Only `URL`, `TextEncoder`, `crypto.subtle` from the host
   (`src/runtime.d.ts`). Adapters live in other packages.
2. **No code in contracts.** Never add string expressions evaluated as JS, `new Function`, `eval`, or function-valued
   schema members. New capability = new JSON operation or a registered plugin operation.
3. **Expression semantics are shared with Rust.** Any change to `src/expr/` needs the same change in
   `hakistack-engine/crates/formspec-core` and new cases in `conformance/expressions.json`; both test suites must
   pass. Keep the corpus portable (no `Infinity`, no JS-only values).
4. **Contract errors are diagnostics, not exceptions** (compile never throws for author errors; sessions refuse to
   open plans with errors). Runtime problems are reported and yield `null`, never a guessed value.
5. **Canonical data is frozen and structurally shared.** Never mutate it; never hand out internal mutable state.
6. **Computed locations are never writable**, not even with `force`.
7. **Don't claim what isn't measured or tested.** Benchmarks go in `bench/results`; compliance numbers come from the
   suite runner; docs mark planned work as planned.
8. Imports use explicit `.js` extensions (the build is plain `tsc`, the output must load in Node).

## Layout

`src/contracts.ts` public contract types · `src/expr` expression compile/evaluate · `src/plan` compiler (schema
index, nodes, derivations, UI) · `src/session` runtime + output · `src/validation` validator port + cfworker adapter
· `src/security.ts` regex checks · `conformance/` shared corpus + JSON Schema suite runner · `bench/` benchmarks ·
`docs/` design documents.
