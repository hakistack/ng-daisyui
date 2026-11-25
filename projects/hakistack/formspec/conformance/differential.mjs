#!/usr/bin/env node
/**
 * Differential test: random expressions and documents evaluated by the TypeScript engine and by Rust (formspec-core
 * through formspec-wasm). Any divergence fails with a reproducible case (seed + expression + data).
 *
 *   npm run test:parity:formspec               # builds the WASM harness when wasm-pack is available
 *   node projects/hakistack/formspec/conformance/differential.mjs --cases 20000 --seed 42
 */
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const PKG = `${ROOT}hakistack-engine/pkg-formspec/formspec_wasm.js`;
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const CASES = arg('--cases', 5000);
const SEED = arg('--seed', 20261118);

if (process.argv.includes('--build') || !existsSync(PKG)) {
  try {
    execSync('wasm-pack --version', { stdio: 'ignore' });
  } catch {
    console.log('⚠ wasm-pack not found: differential test skipped (install it to run TS ↔ Rust parity).');
    process.exit(0);
  }
  execSync('wasm-pack build crates/formspec-wasm --target nodejs --release --out-dir ../../pkg-formspec', {
    cwd: `${ROOT}hakistack-engine`,
    stdio: 'inherit',
  });
}

const ts = await import(`${ROOT}dist/hakistack/formspec/esm/index.js`);
const wasm = createRequire(import.meta.url)(PKG);

let state = SEED >>> 0;
const rand = () => {
  state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
  state ^= state >>> 13;
  return (state >>> 0) / 0x100000000;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const int = (n) => Math.floor(rand() * n);

const KEYS = ['a', 'b', 'c', 'qty', 'price', 'x y', 'ñ', '0'];
const STRINGS = ['', 'a', 'b', 'abc', 'ABC', 'é', '😀', '￿', 'hello world', '2026-01-02', '10', 'true'];
const NUMBERS = [0, 1, -1, 2.5, -2.5, 0.1, 0.2, 1.005, 3, 100, 1e21, 1e-7, 123456789.123, -0.5, 7, 1e308, 0.30000000000000004];

function scalar() {
  const r = rand();
  if (r < 0.15) return null;
  if (r < 0.3) return rand() < 0.5;
  if (r < 0.65) return pick(NUMBERS);
  return pick(STRINGS);
}

function value(depth = 0) {
  const r = rand();
  if (depth > 2 || r < 0.55) return scalar();
  if (r < 0.75) return Array.from({ length: int(4) }, () => value(depth + 1));
  const o = {};
  for (let i = int(4); i > 0; i--) o[pick(KEYS)] = value(depth + 1);
  return o;
}

function doc() {
  return {
    a: value(),
    b: value(),
    c: value(),
    items: Array.from({ length: 1 + int(3) }, () => ({ qty: pick(NUMBERS), price: scalar(), x: value(1) })),
  };
}

const esc = (k) => k.replace(/~/g, '~0').replace(/\//g, '~1');
function ref() {
  const r = rand();
  if (r < 0.2) return { ref: `1/${pick(['qty', 'price', 'x', 'missing'])}` };
  if (r < 0.3) return { ref: pick(['0', '2', '9/a']) };
  const path = [pick(['a', 'b', 'c', 'items', 'nope'])];
  for (let i = int(3); i > 0; i--) path.push(rand() < 0.4 ? String(int(3)) : pick(KEYS));
  return { ref: '/' + path.map(esc).join('/') };
}

const CMP = ['==', '!=', '<', '<=', '>', '>=', 'in', 'notIn', 'contains'];
function expr(depth = 0) {
  if (depth > 3 || rand() < 0.25) return rand() < 0.5 ? ref() : rand() < 0.7 ? scalar() : { literal: value(1) };
  const args = (n) => Array.from({ length: n }, () => expr(depth + 1));
  switch (int(16)) {
    case 0:
      return { [pick(['count', 'sum', 'min', 'max', 'average', 'all', 'any'])]: args(int(4)) };
    case 1:
      return { not: expr(depth + 1) };
    case 2:
      return { compare: [expr(depth + 1), pick(CMP), expr(depth + 1)] };
    case 3:
      return {
        lookup: {
          table: rand() < 0.5 ? { a: 1, b: { c: 2 }, 1: 'one', true: 't' } : [10, 20, [30]],
          keys: args(1 + int(2)),
          ...(rand() < 0.5 ? { default: expr(depth + 1) } : {}),
        },
      };
    case 4:
      return {
        cases: [
          ...Array.from({ length: 1 + int(2) }, () => ({ when: expr(depth + 1), then: expr(depth + 1) })),
          ...(rand() < 0.5 ? [{ else: expr(depth + 1) }] : []),
        ],
      };
    case 5:
      return { concat: args(int(4)) };
    case 6:
      return { coalesce: args(1 + int(3)) };
    case 7:
      return { add: args(int(4)) };
    case 8:
      return { mul: args(int(3)) };
    case 9:
      return { sub: args(2) };
    case 10:
      return { div: args(2) };
    case 11:
      return { round: rand() < 0.5 ? [expr(depth + 1)] : [expr(depth + 1), int(5)] };
    default:
      return ref();
  }
}

function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a === 0 ? 0 : a, b === 0 ? 0 : b);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

let compared = 0;
let rejectedBoth = 0;
for (let i = 0; i < CASES; i++) {
  const e = expr();
  const data = doc();
  const base = ['items', String(int(data.items.length)), 'total'];
  const tsCompiled = ts.compileExpr(e, '#', { limits: ts.DEFAULT_LIMITS });
  let rustCompiled;
  try {
    rustCompiled = wasm.WasmExpr.compile(JSON.stringify(e));
  } catch {
    rustCompiled = null;
  }
  if (!tsCompiled.expr !== !rustCompiled) {
    console.error(`✗ compile divergence (case ${i}, seed ${SEED}): ts=${!!tsCompiled.expr} rust=${!!rustCompiled}\n${JSON.stringify(e)}`);
    process.exit(1);
  }
  if (!rustCompiled) {
    rejectedBoth++;
    continue;
  }
  const tsValue = ts.evaluate(tsCompiled.expr.root, {
    base,
    read: (tokens) =>
      tokens.reduce(
        (cur, t) =>
          cur === null || typeof cur !== 'object'
            ? undefined
            : Array.isArray(cur)
              ? /^(0|[1-9]\d*)$/.test(t)
                ? cur[Number(t)]
                : undefined
              : Object.hasOwn(cur, t)
                ? cur[t]
                : undefined,
        data,
      ),
    select: () => [],
    plugin: () => undefined,
    report: () => {},
  });
  const document = wasm.WasmDocument.parse(JSON.stringify(data));
  const rustValue = JSON.parse(rustCompiled.evaluate_once(document, '/' + base.join('/')));
  document.free();
  rustCompiled.free();
  if (!same(tsValue, rustValue)) {
    console.error(
      `✗ value divergence (case ${i}, seed ${SEED})\nexpr: ${JSON.stringify(e)}\ndata: ${JSON.stringify(data)}\nts:   ${JSON.stringify(tsValue)}\nrust: ${JSON.stringify(rustValue)}`,
    );
    process.exit(1);
  }
  compared++;
}
console.log(`✓ TS and Rust agree on ${compared} random expressions (${rejectedBoth} rejected by both compilers), seed ${SEED}`);
