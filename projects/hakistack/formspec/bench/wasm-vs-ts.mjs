#!/usr/bin/env node
/**
 * TypeScript engine vs Rust/WASM (formspec-core) on the same expressions and data.
 *
 *   npm run build:formspec
 *   (cd hakistack-engine && wasm-pack build crates/formspec-wasm --target nodejs --release --out-dir ../../pkg-formspec)
 *   node projects/hakistack/formspec/bench/wasm-vs-ts.mjs [--json out.json]
 *
 * Three WASM costs are reported separately: cold instantiation, evaluation with JSON serialization on every call,
 * and evaluation against data already resident in WASM memory (the mirrored-state design).
 */
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const ts = await import(new URL('../../../../dist/hakistack/formspec/esm/index.js', import.meta.url).href);

const t0 = performance.now();
const wasm = require('../../../../hakistack-engine/pkg-formspec/formspec_wasm.js');
const coldMs = performance.now() - t0;
if (wasm.abi_version() !== 1) throw new Error('ABI mismatch');

const EXPR = { round: [{ mul: [{ ref: '1/qty' }, { ref: '1/price' }] }, 2] };
const compiledTs = ts.compileExpr(EXPR, '#', { limits: ts.DEFAULT_LIMITS }).expr;
const compiledWasm = wasm.WasmExpr.compile(JSON.stringify(EXPR));

function read(root, tokens) {
  let cur = root;
  for (const t of tokens) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) ? cur[Number(t)] : Object.hasOwn(cur, t) ? cur[t] : undefined;
  }
  return cur;
}

function tsRows(data) {
  const out = new Array(data.rows.length);
  for (let i = 0; i < data.rows.length; i++) {
    out[i] = ts.evaluate(compiledTs.root, {
      base: ['rows', String(i), 'total'],
      read: (t) => read(data, t),
      select: () => [],
      plugin: () => undefined,
      report: () => {},
    });
  }
  return out;
}

function median(fn, runs) {
  fn();
  const s = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    fn();
    s.push(performance.now() - a);
  }
  s.sort((x, y) => x - y);
  return { p50: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] };
}

const results = { coldInstantiateMs: coldMs, bulk: [], single: null };
for (const n of [1_000, 10_000, 100_000]) {
  const data = { rows: Array.from({ length: n }, (_, i) => ({ qty: i % 17, price: 1.25 + (i % 7) })) };
  const runs = n >= 100_000 ? 10 : 30;
  const expect = tsRows(data).reduce((a, b) => a + b, 0);
  const doc = wasm.WasmDocument.parse(JSON.stringify(data));
  const gotResident = compiledWasm.evaluate_rows_resident(doc, '/rows', 'total');
  if (Math.abs(gotResident - expect) > 1e-6 * Math.abs(expect)) throw new Error(`parity: ${gotResident} vs ${expect}`);
  const viaJson = JSON.parse(compiledWasm.evaluate_rows_json(JSON.stringify(data), '/rows', 'total'));
  if (JSON.stringify(viaJson) !== JSON.stringify(tsRows(data))) throw new Error('parity (json path)');
  results.bulk.push({
    rows: n,
    typescriptMs: median(() => tsRows(data), runs),
    wasmWithSerializationMs: median(() => JSON.parse(compiledWasm.evaluate_rows_json(JSON.stringify(data), '/rows', 'total')), runs),
    wasmResidentMs: median(() => compiledWasm.evaluate_rows_resident(doc, '/rows', 'total'), runs),
  });
  doc.free();
}

const small = { rows: [{ qty: 3, price: 2.5 }] };
const smallDoc = wasm.WasmDocument.parse(JSON.stringify(small));
const tsOnce = () =>
  ts.evaluate(compiledTs.root, {
    base: ['rows', '0', 'total'],
    read: (t) => read(small, t),
    select: () => [],
    plugin: () => undefined,
    report: () => {},
  });
const loop = (fn) => () => {
  for (let i = 0; i < 1000; i++) fn();
};
results.single = {
  typescriptUsPerEval: median(loop(tsOnce), 30).p50,
  wasmResidentUsPerEval: median(
    loop(() => compiledWasm.evaluate_once(smallDoc, '/rows/0/total')),
    30,
  ).p50,
};

const env = {
  node: process.version,
  cpu: cpus()[0]?.model,
  platform: `${process.platform} ${process.arch}`,
  date: new Date().toISOString(),
};
console.log(`TS vs WASM — ${env.cpu}, Node ${env.node}`);
console.log(`cold WASM instantiate: ${coldMs.toFixed(2)} ms`);
console.log('bulk row expression (p50 ms):  rows | TypeScript | WASM incl. JSON | WASM resident');
for (const b of results.bulk) {
  console.log(
    `  ${String(b.rows).padStart(7)} | ${b.typescriptMs.p50.toFixed(3).padStart(10)} | ${b.wasmWithSerializationMs.p50.toFixed(3).padStart(15)} | ${b.wasmResidentMs.p50.toFixed(3).padStart(13)}`,
  );
}
console.log(
  `single evaluation (µs, per call): TypeScript ${results.single.typescriptUsPerEval.toFixed(3)} · WASM resident ${results.single.wasmResidentUsPerEval.toFixed(3)}`,
);
const out = process.argv.indexOf('--json');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ env, results }, null, 2));
