# Rust / WASM strategy — decided by measurement

## 1. What was measured (2026-11-18, Apple M1 Max, Node 24.16, `bench/results/wasm-vs-ts.json`)

Same expression (`round(mul(1/qty, 1/price), 2)`), same data, outputs compared for equality inside the benchmark.
Rust: `formspec-core` compiled with `wasm-pack --release` (`-O3`), loaded with the Node target.

| Workload (p50) | TypeScript | WASM incl. JSON transfer | WASM, data resident |
|---|---:|---:|---:|
| 1,000 row evaluations | 0.389 ms | 0.885 ms | 0.427 ms |
| 10,000 | 2.997 ms | 8.573 ms | 4.310 ms |
| 100,000 | 32.683 ms | 89.616 ms | 42.916 ms |
| one evaluation (keystroke shape) | 0.30 µs | — | 0.74 µs |
| cold instantiate | — | 1.07 ms | |
| bundle (expression evaluator only) | — | 199 KB raw / 86 KB gzip | |

And the whole TypeScript session on a 3,000-field form (PERFORMANCE.md): annotated keystroke 0.149 ms p50 /
0.195 ms p95; full validation of filled data 2.19 ms p50.

## 2. Decision

1. **TypeScript is the default engine and what `engine: 'auto'` runs.** V8's JIT beats this Rust implementation even
   with data resident in WASM (1.3×), and serialization makes WASM 2.7× slower. Per-keystroke latency is already
   two orders of magnitude under a 16 ms frame; a boundary crossing can only add to it.
2. **No WASM kernel is shipped or auto-selected.** `engine: 'wasm'` fails with `ENGINE_UNAVAILABLE` instead of
   pretending. The registration seam (`registerWasmKernel`) exists so a future kernel plugs in without API changes.
3. **Rust stays, for what it proves:**
   - *Server parity.* Rust services evaluate the same `x-computed` / `x-rules` with identical results
     (`formspec-core`, same corpus as TS). Node services use the TS engine directly.
   - *Linear-time regular expressions.* A Rust validator (`jsonschema` with `PatternOptions::regex()`, or `boon`)
     removes the ReDoS class that the TS side mitigates heuristically. To evaluate on size: both pull `regex`.
   - *Bulk/offline work* only if an optimized kernel wins on the benchmark (below).

## 3. Conditions to ship a WASM kernel

A kernel is enabled in `auto` only when `bench/wasm-vs-ts.mjs` (extended to whole-session workloads) shows it
faster than TypeScript on the target workload **including** boundary costs, with the parity corpus green. Hypotheses
worth testing first, cheapest first:

1. Remove per-read cloning in `Scope::read` (return references / dense value slots) and per-row token allocation.
2. Dense numeric node ids + typed-array value columns for numeric fields (the `engine-core` bitset pattern).
3. Move the whole propagation loop (dependents, ranks, instance enumeration) into Rust so one call settles a
   transaction; ship deltas, never whole documents.
4. Worker offloading for imports / batch recompute of very large arrays, where latency is not interactive.

## 4. Loading and ABI (for when a kernel ships)

- Entry point `@hakistack/formspec/wasm` registers the kernel; importing the core never pulls WASM (tree-shaking
  seam, same pattern as ng-daisyui's `engine-loader`).
- Lazy, cached instantiation; inline base64 by default with a URL override for CSP/caching (ng-daisyui precedent).
- SSR: `createFormSessionSync` or `engine: 'typescript'` on the server; hydration reuses the snapshot, never a
  different engine mid-session.
- `abi_version()` is checked at load; a mismatch falls back (auto) or fails (wasm) with the reason.
- Distribution: generated JS glue + WASM committed or built in CI (ADR-0007 policy); consumers never need Rust.
