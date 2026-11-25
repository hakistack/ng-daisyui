#!/usr/bin/env node
/**
 * Consumer smoke test for @hakistack/formspec: pack the BUILT package, install it into a clean Node project
 * outside the repository, then run a headless session in plain Node. Asserts that no Angular, ng-daisyui,
 * Tailwind or daisyUI package was installed — the core must be usable without any of them.
 *
 *   npm run build:formspec && npm run test:consumer:formspec
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist/hakistack/formspec');
if (!existsSync(join(DIST, 'package.json'))) {
  console.error('dist/hakistack/formspec is missing — run `npm run build:formspec` first.');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'formspec-consumer-'));
const run = (cmd, cwd = work) =>
  execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'inherit'] })
    .toString()
    .trim();
try {
  const tarball = run(`npm pack ${JSON.stringify(DIST)} --pack-destination ${JSON.stringify(work)} --silent`)
    .split('\n')
    .pop();
  writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'formspec-consumer', private: true, type: 'module' }));
  run(`npm install --no-audit --no-fund --silent ${JSON.stringify(join(work, tarball))}`);

  const forbidden = ['@angular', '@hakistack/ng-daisyui', 'tailwindcss', 'daisyui', 'rxjs'];
  const installed = readdirSync(join(work, 'node_modules'))
    .filter((n) => !n.startsWith('.'))
    .flatMap((n) => (n.startsWith('@') ? readdirSync(join(work, 'node_modules', n)).map((s) => `${n}/${s}`) : [n]));
  const leaked = installed.filter((n) => forbidden.some((f) => n === f || n.startsWith(f + '/')));
  if (leaked.length) throw new Error(`Forbidden packages installed with formspec: ${leaked.join(', ')}`);

  writeFileSync(
    join(work, 'smoke.mjs'),
    `import { createFormSession, compileForm } from '@hakistack/formspec';
const schema = {
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1 },
    items: { type: 'array', items: { type: 'object', properties: { qty: { type: 'number' }, price: { type: 'number' },
      total: { type: 'number', 'x-computed': { mul: [{ ref: '1/qty' }, { ref: '1/price' }] } } } } },
    sum: { type: 'number', 'x-computed': { sum: { path: '/items/*/total' } } },
  },
};
const plan = compileForm({ schema });
const session = await createFormSession(plan, { data: { items: [{ qty: 2, price: 3 }] } });
if (session.get('/sum') !== 6) throw new Error('computed sum');
if (session.validate().valid) throw new Error('name is required');
session.setValue('/name', 'Ada');
if (!session.validate().valid) throw new Error(JSON.stringify(session.validate().issues));
if (session.setValue('/sum', 1).ok) throw new Error('computed write must be rejected');
console.log('engine:', session.engine.mode, '-', session.engine.reason);
`,
  );
  console.log(run('node smoke.mjs'));
  console.log(`✓ @hakistack/formspec installs and runs in plain Node with ${installed.length} package(s): ${installed.join(', ')}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
