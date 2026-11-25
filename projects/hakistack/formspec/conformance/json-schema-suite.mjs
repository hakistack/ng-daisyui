#!/usr/bin/env node
/**
 * Runs the official JSON-Schema-Test-Suite (draft 2020-12, pinned) through formspec's validator adapter, exactly
 * as sessions use it, and compares the outcome with the checked-in list of known failures.
 *
 *   npm run build:formspec && npm run test:conformance:formspec            # check
 *   npm run test:conformance:formspec -- --update                          # rewrite known failures + report
 *
 * Fails on any unexpected failure AND on any unexpected pass (a fixed gap must be removed from the list).
 * Required tests run with `format` as an annotation (the 2020-12 default); `optional/format` runs with assertion.
 */
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUITE_TAG = 'Test-JSON-Schema-Acceptance-1.041';
const SUITE_COMMIT = '245a45abc90190c0bff04d97e6d2b541b4bb9f12';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '../../../..');
const SUITE = join(ROOT, '.cache/json-schema-test-suite');
const KNOWN = join(HERE, 'json-schema-known-failures.json');
const REPORT = join(HERE, 'json-schema-report.json');
const update = process.argv.includes('--update');

if (!existsSync(join(SUITE, 'tests/draft2020-12'))) {
  execSync(
    `git clone --quiet --depth 1 --branch ${SUITE_TAG} https://github.com/json-schema-org/JSON-Schema-Test-Suite.git ${JSON.stringify(SUITE)}`,
    { stdio: 'inherit' },
  );
}
const head = execSync('git rev-parse HEAD', { cwd: SUITE }).toString().trim();
if (head !== SUITE_COMMIT)
  throw new Error(`Suite checkout is ${head}, expected ${SUITE_COMMIT} (${SUITE_TAG}). Delete .cache/json-schema-test-suite.`);

const { cfworkerValidator } = await import(new URL('../../../../dist/hakistack/formspec/esm/index.js', import.meta.url).href);

const remotes = {};
const walkRemotes = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkRemotes(full);
    else if (name.endsWith('.json'))
      remotes[`http://localhost:1234/${relative(join(SUITE, 'remotes'), full).split('\\').join('/')}`] = JSON.parse(
        readFileSync(full, 'utf8'),
      );
  }
};
walkRemotes(join(SUITE, 'remotes'));

function runFile(file, group, formats) {
  const out = [];
  for (const [ci, testCase] of JSON.parse(readFileSync(file, 'utf8')).entries()) {
    let compiled;
    let compileError;
    try {
      compiled = cfworkerValidator.compile({ schema: testCase.schema, resources: remotes, formats });
    } catch (e) {
      compileError = e.message;
    }
    for (const [ti, t] of testCase.tests.entries()) {
      const id = `${group}/${file.split('/').pop().replace('.json', '')}#${ci}.${ti}`;
      let valid;
      try {
        valid = compiled ? compiled.validate(t.data).length === 0 : undefined;
      } catch {
        valid = undefined;
      }
      out.push({ id, case: testCase.description, test: t.description, pass: valid === t.valid, error: compileError });
    }
  }
  return out;
}

const groups = [
  { name: 'required', dir: join(SUITE, 'tests/draft2020-12'), formats: { mode: 'annotation' } },
  { name: 'optional', dir: join(SUITE, 'tests/draft2020-12/optional'), formats: { mode: 'annotation' } },
  { name: 'format', dir: join(SUITE, 'tests/draft2020-12/optional/format'), formats: { mode: 'assert' } },
];

const results = [];
for (const g of groups) {
  for (const name of readdirSync(g.dir)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    if (g.name === 'optional' && name === 'format-assertion.json') continue;
    results.push(...runFile(join(g.dir, name), g.name, g.formats));
  }
}

const summary = {};
for (const r of results) {
  const g = r.id.split('/')[0];
  summary[g] ??= { total: 0, passed: 0 };
  summary[g].total++;
  if (r.pass) summary[g].passed++;
}
const failing = results
  .filter((r) => !r.pass)
  .map((r) => r.id)
  .sort();

if (update) {
  writeFileSync(
    KNOWN,
    JSON.stringify({ suite: SUITE_TAG, commit: SUITE_COMMIT, validator: 'cfworker', failures: failing }, null, 2) + '\n',
  );
  const byFile = {};
  for (const r of results) {
    const key = r.id.split('#')[0];
    byFile[key] ??= { total: 0, passed: 0 };
    byFile[key].total++;
    if (r.pass) byFile[key].passed++;
  }
  writeFileSync(
    REPORT,
    JSON.stringify({ suite: SUITE_TAG, commit: SUITE_COMMIT, validator: 'cfworker', summary, files: byFile }, null, 2) + '\n',
  );
}

for (const [g, s] of Object.entries(summary))
  console.log(`${g.padEnd(9)} ${s.passed}/${s.total} passed (${((100 * s.passed) / s.total).toFixed(1)}%)`);

const known = existsSync(KNOWN) ? new Set(JSON.parse(readFileSync(KNOWN, 'utf8')).failures) : new Set();
const unexpectedFail = failing.filter((id) => !known.has(id));
const unexpectedPass = [...known].filter((id) => !failing.includes(id));
if (unexpectedFail.length || unexpectedPass.length) {
  for (const id of unexpectedFail) console.error(`✗ unexpected failure: ${id}`);
  for (const id of unexpectedPass) console.error(`✗ unexpected pass (remove from known failures): ${id}`);
  process.exit(1);
}
console.log(`✓ matches the known-failure list (${failing.length} known gaps, see conformance/json-schema-known-failures.json)`);
