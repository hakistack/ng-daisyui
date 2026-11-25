#!/usr/bin/env node
/**
 * Reproducible benchmark of the formspec engine on generated forms (50 → 3,000 fields), Node host.
 *
 *   npm run build:formspec && node --expose-gc projects/hakistack/formspec/bench/bench.mjs [--json out.json]
 *
 * The generator and every measurement live in suite.mjs (a pure ES module shared with the browser runner,
 * browser.mjs); this file only injects the Node clock and heap probe and prints / writes the results.
 * Every number is measured on the machine that runs this script; nothing is estimated.
 */
import { cpus, totalmem } from 'node:os';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { runSuite, formatTable } from './suite.mjs';

const lib = await import(new URL('../../../../dist/hakistack/formspec/esm/index.js', import.meta.url).href);

const heap = () => {
  globalThis.gc?.();
  return process.memoryUsage().heapUsed;
};

const results = await runSuite(lib, { now: () => performance.now(), heap });

const env = {
  date: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  memoryGB: Math.round(totalmem() / 2 ** 30),
  gcExposed: typeof globalThis.gc === 'function',
  engine: 'typescript',
};

console.log(`formspec benchmark — ${env.cpu}, ${env.cores} cores, ${env.memoryGB} GB, Node ${env.node}, ${env.platform}`);
console.log('times in ms as p50 / p95\n');
console.log(formatTable(results));

const out = process.argv.indexOf('--json');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ env, results }, null, 2));
