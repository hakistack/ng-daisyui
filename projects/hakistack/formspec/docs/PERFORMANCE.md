# Performance

All numbers are measured; raw data in `bench/results/*.json`. Re-run with `npm run bench:formspec` (Node),
`npm run bench:formspec:browser` (browsers, Playwright) and `node projects/hakistack/formspec/bench/wasm-vs-ts.mjs`
(after building `pkg-formspec`, see WASM_STRATEGY.md).

## Methodology

- Machine: Apple M1 Max, 10 cores, 64 GB, macOS 15.8 (darwin arm64). TypeScript engine, built package
  (`dist/hakistack/formspec/esm`).
- One suite, two hosts: the form generator and every measurement live in `bench/suite.mjs`, a pure ES module with no
  Node or DOM APIs. `bench/bench.mjs` runs it in Node; `bench/browser.mjs` runs the same module inside real browsers.
- Generated forms: sections of 20 fields (booleans annotated `x-inspection.severity`, numbers, strings; every field
  filled), a 20-row array with a row-computed total and a sum, a per-section `count` selector over annotations, a
  form-wide annotation `count`, a verdict (`cases`), one `SHOW` rule per section field.
- Each measurement: warm-up, then N samples (`performance.now()`), reported p50 / p95 in milliseconds. Heap: average
  over 20 sessions of the same plan, measured as the heap delta after a forced GC.
- Node: v24.16.0 with `--expose-gc`; heap = `process.memoryUsage().heapUsed` after `gc()`.
- Browsers: `bench/browser.mjs` starts a static `node:http` server on 127.0.0.1 that serves the built package, the suite
  and one HTML page; an import map resolves the package's only bare import, `@cfworker/json-schema`, to its ESM build.
  The page is served with COOP/COEP headers (cross-origin isolated), which gives Chromium a 5 µs `performance.now()`
  resolution. Playwright 1.59.1 launches each browser installed in its cache (headless), runs the suite in the page
  and collects the results; `bench/results/browser-<engine>.json` records the browser version, user agent, OS, CPU,
  timer resolution and heap method.
  - Chromium heap: launched with `--js-flags=--expose-gc --enable-precise-memory-info`; heap =
    `performance.memory.usedJSHeapSize` after two `gc()` calls (one pass does not settle a page heap). Chromium uses V8
    pointer compression and Node does not, so browser heap figures are roughly half of Node's for the same objects;
    compare heap within a host, not across hosts.
  - Browsers without `performance.memory` / `measureUserAgentSpecificMemory` (Firefox, WebKit) report heap as n/a.
  - Values below the timer resolution read as 0.000 (Chromium quantizes to 0.005 ms), so sub-10 µs rows are coarse.
- Measured browsers: Chromium 147.0.7727.15 (Playwright build, headless). Firefox and WebKit are supported by the
  runner but were not installed on the benchmark machine, so they have no numbers yet. Mobile devices are not measured.

## Results — Node v24.16.0 (ms, p50 / p95)

| | 50 | 200 | 500 | 1,000 | 3,000 fields |
|---|---|---|---|---|---|
| plan nodes / derivations | 53 / 46 | 207 / 193 | 471 / 445 | 955 / 907 | 2825 / 2692 |
| compile (once per contract) | 1.25 / 1.70 | 4.33 / 4.96 | 8.27 / 9.40 | 16.44 / 17.51 | 52.90 / 54.99 |
| open session | 0.163 / 0.435 | 0.376 / 0.467 | 0.615 / 1.13 | 1.18 / 2.27 | 4.40 / 5.59 |
| keystroke, annotated flag (2 counts + verdict) | 0.026 / 0.032 | 0.026 / 0.033 | 0.045 / 0.053 | 0.060 / 0.066 | 0.147 / 0.176 |
| keystroke, isolated text | 0.006 / 0.011 | < 0.005 / 0.008 | 0.011 / 0.016 | 0.012 / 0.013 | 0.027 |
| keystroke, row qty (row total + sum) | 0.025 / 0.031 | 0.015 / 0.018 | 0.021 / 0.031 | 0.026 / 0.036 | 0.049 / 0.050 |
| rule toggle (section SHOW) | 0.021 / 0.040 | 0.020 / 0.030 | 0.022 / 0.023 | 0.025 / 0.026 | 0.040 / 0.043 |
| write + full validation | 0.083 / 0.146 | 0.190 / 0.211 | 0.418 / 0.448 | 0.682 / 0.707 | 1.98 / 2.22 |
| array insert + remove | 0.073 / 0.094 | 0.067 / 0.075 | 0.077 / 0.085 | 0.082 / 0.093 | 0.119 / 0.138 |
| field state read | < 0.005 | < 0.005 | < 0.005 | < 0.005 | < 0.005 |
| session heap (KB) | 9 | 49 | 94 | 181 | 676 |

## Results — Chromium 147.0.7727.15, headless (ms, p50 / p95)

Same machine, same suite, `bench/results/browser-chromium.json`.

| | 50 | 200 | 500 | 1,000 | 3,000 fields |
|---|---|---|---|---|---|
| plan nodes / derivations | 53 / 46 | 207 / 193 | 471 / 445 | 955 / 907 | 2825 / 2692 |
| compile (once per contract) | 0.815 / 1.23 | 3.45 / 4.09 | 7.04 / 7.78 | 14.18 / 14.91 | 40.16 / 42.85 |
| open session | 0.135 / 0.280 | 0.315 / 0.605 | 0.535 / 0.635 | 0.950 / 1.70 | 3.59 / 4.15 |
| keystroke, annotated flag (2 counts + verdict) | 0.020 / 0.030 | 0.025 / 0.030 | 0.035 / 0.045 | 0.050 / 0.070 | 0.125 / 0.150 |
| keystroke, isolated text | 0.005 / 0.010 | 0.005 / 0.010 | 0.010 / 0.015 | 0.010 / 0.015 | 0.025 / 0.030 |
| keystroke, row qty (row total + sum) | 0.020 / 0.025 | 0.015 / 0.020 | 0.020 / 0.025 | 0.025 / 0.030 | 0.045 / 0.050 |
| rule toggle (section SHOW) | 0.020 / 0.030 | 0.020 / 0.025 | 0.020 | 0.020 / 0.025 | 0.035 / 0.040 |
| write + full validation | 0.070 / 0.120 | 0.160 / 0.185 | 0.305 / 0.360 | 0.575 / 0.585 | 1.64 / 1.78 |
| array insert + remove | 0.070 / 0.090 | 0.060 / 0.070 | 0.065 / 0.075 | 0.070 / 0.075 | 0.110 / 0.125 |
| field state read | < 0.005 | < 0.005 | < 0.005 | < 0.005 | < 0.005 |
| session heap (KB, pointer-compressed) | 9 | 26 | 48 | 94 | 340 |

On this machine, desktop Chromium is as fast as or faster than Node on most rows (at 3,000 fields: compile 40 ms vs 53 ms; annotated-flag keystroke 0.125 / 0.150 ms vs 0.147 / 0.176 ms; write + full validation 1.64 / 1.78 ms vs 1.98 / 2.22 ms). Firefox, WebKit and mobile hardware are not measured yet.

Bundle: the core is per-file ESM, `sideEffects: false`; packed tarball 0.07 MB (74 files incl. maps and typings).
Its only runtime dependency, `@cfworker/json-schema`, is 6.6 KB gzip.

## Reading the numbers

- Interactive work (writes, propagation, rules) stays far below one frame at 3,000 fields; nothing per keystroke is
  async or deferred.
- Row-bound expressions recompute one row, not the array (`keystroke, row qty` is flat in form size).
- The largest costs are one-off: compiling (cache the plan; `compileForm` is pure and the result reusable across
  sessions) and full validation (run on blur/submit or debounced for very large forms; subtree validation is a
  roadmap item).
- Virtualization is a renderer concern; it is not needed for small forms and is not applied by the engine.

## Optimizations already in the design

Sessions of the same plan share one compiled validator (it is stateless); measured at 3,000 fields this took session
opening from 15.8 to 4.4 ms (Node) and per-session heap from 1,675 to 676 KB.


Template-level dependency DAG computed once; row binding; single rank-ordered pass per transaction; frozen
structural sharing (no deep copies, safe to expose); validation cached per data version; dirty-set-free writes when
a value does not change (no event, no propagation).
