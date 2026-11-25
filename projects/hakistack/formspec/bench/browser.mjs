#!/usr/bin/env node
/**
 * Runs the formspec benchmark suite (suite.mjs) inside real browsers with Playwright.
 *
 *   npm run bench:formspec:browser
 *   node projects/hakistack/formspec/bench/browser.mjs [--browsers chromium,firefox,webkit] [--sizes 50,3000] [--headed]
 *
 * A tiny node:http server (127.0.0.1, random port) serves the BUILT package (dist/hakistack/formspec/esm), the
 * suite and one HTML page; an import map resolves the package's only bare import, `@cfworker/json-schema`, to
 * node_modules/@cfworker/json-schema/dist/esm served by the same server. Each installed Playwright browser loads the
 * page, the suite runs in the page with performance.now(), and the results come back over page.evaluate.
 *
 * Heap: Chromium is launched with --js-flags=--expose-gc and --enable-precise-memory-info, so the probe forces GC
 * (twice; one pass does not settle a page heap) and reads performance.memory.usedJSHeapSize, the same gc-then-read
 * approach as the Node runner. Where neither
 * performance.memory nor performance.measureUserAgentSpecificMemory exists (Firefox, WebKit), heap is null.
 *
 * Output: the same table as bench.mjs per browser, and bench/results/browser-<engine>.json with environment info.
 * Browsers that are not installed in the Playwright cache are skipped with a message (nothing is downloaded).
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, totalmem, release, type as osType } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatTable, SIZES } from './suite.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const distDir = join(root, 'dist/hakistack/formspec/esm');
const cfworkerDir = join(root, 'node_modules/@cfworker/json-schema/dist/esm');
const resultsDir = join(here, 'results');

if (!existsSync(join(distDir, 'index.js'))) {
  console.error(`formspec browser benchmark: built package not found at ${distDir}.`);
  console.error('Build it first: node scripts/build-formspec.mjs (or run npm run bench:formspec:browser, which builds).');
  process.exit(1);
}
if (!existsSync(join(cfworkerDir, 'index.js'))) {
  console.error(`formspec browser benchmark: ${cfworkerDir}/index.js not found — run npm install.`);
  process.exit(1);
}

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const engines = (arg('browsers') ?? 'chromium,firefox,webkit')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const sizes = arg('sizes') ? arg('sizes').split(',').map(Number) : SIZES;
const headless = !process.argv.includes('--headed');

// ---------------------------------------------------------------------------------------------- static server

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>formspec browser benchmark</title>
<script type="importmap">{ "imports": { "@cfworker/json-schema": "/vendor/cfworker-json-schema/index.js" } }</script>
</head>
<body>
<p id="status">loading…</p>
<script type="module">
  import * as lib from '/formspec/index.js';
  import { runSuite } from '/bench/suite.mjs';

  const status = document.getElementById('status');
  const gc = typeof globalThis.gc === 'function' ? () => globalThis.gc() : null;
  let heapMethod = null;
  let heap;
  if (performance.memory && gc) {
    // Two forced GCs: in Chromium one gc() does not settle the heap (the second still frees ~100 KB of page
    // garbage), which made the 20-session delta negative on small forms.
    heapMethod = 'gc() x2 + performance.memory.usedJSHeapSize (precise)';
    heap = () => { gc(); gc(); return performance.memory.usedJSHeapSize; };
  } else if (typeof performance.measureUserAgentSpecificMemory === 'function' && globalThis.crossOriginIsolated) {
    heapMethod = 'performance.measureUserAgentSpecificMemory()';
    heap = async () => (await performance.measureUserAgentSpecificMemory()).bytes;
  }

  // Smallest non-zero step of performance.now(): browsers coarsen the clock (more without cross-origin isolation).
  function timerResolutionMs() {
    let min = Infinity;
    for (let i = 0; i < 2000; i++) {
      const a = performance.now();
      let b = a;
      while (b === a) b = performance.now();
      min = Math.min(min, b - a);
    }
    return min;
  }

  window.__formspecBench = {
    heapMethod,
    timerResolutionMs: timerResolutionMs(),
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    async run(sizes) {
      status.textContent = 'running…';
      const results = await runSuite(lib, {
        sizes,
        now: () => performance.now(),
        heap,
        onProgress: (size) => { status.textContent = 'done ' + size + ' fields'; },
      });
      status.textContent = 'done';
      return results;
    },
  };
</script>
</body>
</html>`;

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.map': 'application/json', '.html': 'text/html' };
const mounts = [
  ['/formspec/', distDir],
  ['/vendor/cfworker-json-schema/', cfworkerDir],
];

function send(res, status, body, type = 'text/plain') {
  res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    // Cross-origin isolation, so measureUserAgentSpecificMemory is usable where a browser implements it.
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
  });
  res.end(body);
}

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/' || path === '/index.html') return send(res, 200, PAGE, 'text/html');
  if (path === '/bench/suite.mjs') return send(res, 200, readFileSync(join(here, 'suite.mjs')), 'text/javascript');
  for (const [prefix, dir] of mounts) {
    if (!path.startsWith(prefix)) continue;
    const file = resolve(dir, path.slice(prefix.length));
    if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) break;
    return send(res, 200, readFileSync(file), MIME[extname(file)] ?? 'application/octet-stream');
  }
  send(res, 404, `not found: ${path}`);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------------------------------------- browsers

const playwright = await import('playwright');
const host = {
  os: `${osType()} ${release()} (${process.platform} ${process.arch})`,
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  memoryGB: Math.round(totalmem() / 2 ** 30),
  node: process.version,
  playwright: JSON.parse(readFileSync(join(root, 'node_modules/playwright/package.json'), 'utf8')).version,
};

const launchArgs = { chromium: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] };
let ran = 0;
let failed = 0;
mkdirSync(resultsDir, { recursive: true });

for (const engine of engines) {
  const type = playwright[engine];
  if (!type) {
    console.error(`unknown browser "${engine}" (use chromium, firefox, webkit)`);
    failed++;
    continue;
  }
  let browser;
  try {
    browser = await type.launch({ headless, args: launchArgs[engine] ?? [] });
  } catch (error) {
    if (/Executable doesn't exist|npx playwright install/i.test(String(error?.message))) {
      console.log(`\n[${engine}] skipped — not installed in the Playwright cache (npx playwright install ${engine}).`);
      continue;
    }
    throw error;
  }
  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e));
    page.on('console', (m) => m.type() === 'error' && pageErrors.push(new Error(m.text())));
    await page.goto(origin);
    await page
      .waitForFunction(() => window.__formspecBench, null, { timeout: 30_000 })
      .catch(() => {
        throw new Error(`[${engine}] the bench page did not load: ${pageErrors.map((e) => e.message).join('; ') || 'timeout'}`);
      });
    const info = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      heapMethod: window.__formspecBench.heapMethod,
      crossOriginIsolated: window.__formspecBench.crossOriginIsolated,
      timerResolutionMs: window.__formspecBench.timerResolutionMs,
    }));
    const t0 = Date.now();
    const results = await page.evaluate((s) => window.__formspecBench.run(s), sizes);
    if (pageErrors.length) throw pageErrors[0];

    const env = {
      date: new Date().toISOString(),
      engine: 'typescript',
      host: 'browser',
      browser: { name: engine, version: browser.version(), headless, userAgent: info.userAgent },
      heapMethod: info.heapMethod,
      crossOriginIsolated: info.crossOriginIsolated,
      timerResolutionMs: info.timerResolutionMs,
      os: host.os,
      cpu: host.cpu,
      cores: host.cores,
      memoryGB: host.memoryGB,
      node: host.node,
      playwright: host.playwright,
      wallSeconds: Math.round((Date.now() - t0) / 100) / 10,
    };
    console.log(
      `\nformspec benchmark — ${engine} ${env.browser.version}${headless ? ' (headless)' : ''}, ${host.cpu}, ${host.cores} cores, ${host.memoryGB} GB, ${host.os}`,
    );
    console.log(
      `times in ms as p50 / p95; performance.now() resolution ${info.timerResolutionMs} ms; heap: ${info.heapMethod ?? 'not available in this browser'}\n`,
    );
    console.log(formatTable(results));
    const file = join(resultsDir, `browser-${engine}.json`);
    writeFileSync(file, JSON.stringify({ env, results }, null, 2) + '\n');
    console.log(`\nwrote ${file}`);
    ran++;
  } catch (error) {
    console.error(`\n[${engine}] failed: ${error?.stack ?? error}`);
    failed++;
  } finally {
    await browser.close();
  }
}

server.close();
if (ran === 0) {
  console.error('\nNo browser ran. Install one with: npx playwright install chromium');
  process.exit(1);
}
process.exit(failed ? 1 : 0);
