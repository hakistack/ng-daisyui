#!/usr/bin/env node
/**
 * Builds @hakistack/formspec (framework-agnostic TypeScript, no ng-packagr): `tsc` emits per-file ESM + .d.ts
 * into dist/hakistack/formspec/esm, then the manifest and docs are copied next to it. Sources import with
 * explicit `.js` extensions, so the output loads in Node and in bundlers without a bundling step.
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(ROOT, 'projects/hakistack/formspec');
const OUT = resolve(ROOT, 'dist/hakistack/formspec');

rmSync(OUT, { recursive: true, force: true });
execSync(`npx tsc -p ${JSON.stringify(resolve(SRC, 'tsconfig.lib.json'))}`, { stdio: 'inherit', cwd: ROOT });
for (const file of ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'docs']) {
  if (existsSync(resolve(SRC, file))) cpSync(resolve(SRC, file), resolve(OUT, file), { recursive: true });
}
console.log(`✓ ${OUT.replace(ROOT + '/', '')}`);
