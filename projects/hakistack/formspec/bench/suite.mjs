/**
 * The formspec benchmark suite as a pure ES module: no Node or DOM APIs, so the same code runs under Node
 * (bench.mjs) and inside a real browser page (browser.mjs). The host injects the library, the clock and
 * (optionally) a heap probe.
 *
 *   runSuite(lib, { sizes, now, heap })
 *     lib   — the formspec module namespace (needs compileForm + createFormSessionSync)
 *     now   — () => milliseconds (performance.now in both hosts)
 *     heap  — optional () => bytes | null | Promise<bytes | null>; when absent or null, sessionHeapKB is null
 *
 * Shape per form: sections of 20 fields (boolean "deficiency" flags annotated with x-inspection.severity,
 * numbers, strings), one array of rows with a row-computed total, per-section counts, an annotation-selector
 * count over the whole form, a grand total, and one SHOW rule per section. Every field starts filled, so validation
 * walks real values. Every number is measured on the machine that runs the suite; nothing is estimated.
 */

export const SIZES = [50, 200, 500, 1000, 3000];
export const ROWS = 20;

export function generate(fields) {
  const sections = Math.max(1, Math.round((fields * 0.85) / 20));
  const properties = {};
  const ui = [];
  for (let s = 0; s < sections; s++) {
    const props = { enabled: { type: 'boolean', default: true } };
    for (let f = 0; f < 19; f++) {
      const kind = f % 3;
      props[`f${f}`] =
        kind === 0
          ? { type: 'boolean', 'x-inspection': { severity: f % 2 ? 'major' : 'minor' } }
          : kind === 1
            ? { type: 'number', minimum: 0 }
            : { type: 'string', maxLength: 200 };
    }
    props.deficiencies = { type: 'integer', 'x-computed': { count: { path: '1', where: { 'x-inspection': { severity: 'major' } } } } };
    properties[`s${s}`] = { type: 'object', properties: props };
    ui.push({
      type: 'Group',
      label: `Section ${s}`,
      elements: Object.keys(props).map((k) => ({
        type: 'Control',
        scope: `#/properties/s${s}/properties/${k}`,
        ...(k !== 'enabled'
          ? { rule: { effect: 'SHOW', condition: { scope: `#/properties/s${s}/properties/enabled`, schema: { const: true } } } }
          : {}),
      })),
    });
  }
  properties.rows = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        qty: { type: 'number' },
        price: { type: 'number' },
        total: { type: 'number', 'x-computed': { mul: [{ ref: '1/qty' }, { ref: '1/price' }] } },
      },
    },
  };
  properties.rowsTotal = { type: 'number', 'x-computed': { sum: { path: '/rows/*/total' } } };
  properties.majors = { type: 'integer', 'x-computed': { count: { where: { 'x-inspection': { severity: 'major' } } } } };
  properties.result = {
    type: 'string',
    'x-computed': { cases: [{ when: { compare: [{ ref: '/majors' }, '>', 3] }, then: 'FAIL' }, { else: 'PASS' }] },
  };
  ui.push(
    { type: 'Control', scope: '#/properties/rows' },
    { type: 'Control', scope: '#/properties/majors' },
    { type: 'Control', scope: '#/properties/result' },
  );
  const schema = { type: 'object', properties };
  const data = { rows: Array.from({ length: ROWS }, (_, i) => ({ qty: i, price: 2 })) };
  for (let s = 0; s < sections; s++) {
    const section = { enabled: true };
    for (let f = 0; f < 19; f++) section[`f${f}`] = f % 3 === 0 ? f % 4 === 0 : f % 3 === 1 ? f * 3 : `value ${s}.${f}`;
    data[`s${s}`] = section;
  }
  return { schema, uiSchema: { type: 'VerticalLayout', elements: ui }, data, sections };
}

export function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: q(0.5), p95: q(0.95), min: s[0], max: s[s.length - 1] };
}

/** Runs the whole suite and resolves to one result object per size (same shape bench.mjs always wrote). */
export async function runSuite(lib, { sizes = SIZES, now, heap, onProgress } = {}) {
  const { compileForm, createFormSessionSync } = lib;
  if (typeof now !== 'function') throw new Error('runSuite: options.now (a millisecond clock) is required');

  const time = (fn, iterations, warmup = Math.min(20, iterations)) => {
    for (let i = 0; i < warmup; i++) fn(i);
    const samples = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = now();
      fn(i);
      samples.push(now() - t0);
    }
    return stats(samples);
  };
  const probe = async () => (heap ? await heap() : null);

  const results = [];
  for (const size of sizes) {
    const def = generate(size);
    const compile = time(() => compileForm(def), size >= 1000 ? 10 : 30, 3);
    const plan = compileForm(def);
    if (plan.diagnostics.some((d) => d.severity === 'error')) throw new Error(JSON.stringify(plan.diagnostics.slice(0, 3)));
    const open = time(() => createFormSessionSync(plan, { data: def.data }), size >= 1000 ? 10 : 30, 3);

    const SAMPLE = 20;
    const before = await probe();
    const kept = Array.from({ length: SAMPLE }, () => createFormSessionSync(plan, { data: def.data }));
    const after = await probe();
    const sessionHeapKB = before == null || after == null ? null : Math.round((after - before) / SAMPLE / 1024);
    kept.forEach((k) => k.dispose());
    kept.length = 0;
    const session = createFormSessionSync(plan, { data: def.data });
    if (plan.nodes[plan.byPointer.get('/s0/f3')].schema['x-inspection']?.severity !== 'major')
      throw new Error('generator drift: /s0/f3 must be a major flag');

    const flag = '/s0/f3';
    const keyFlag = time((i) => session.setValue(flag, i % 2 === 0), 300);
    const keyText = time((i) => session.setValue('/s0/f2', `text ${i}`), 300);
    if (session.get('/majors') === undefined) throw new Error('majors not computed');
    const keyRow = time((i) => session.setValue(`/rows/${i % ROWS}/qty`, i), 300);
    const toggleRule = time((i) => session.setValue('/s0/enabled', i % 2 === 0), 100);
    const validate = time(
      (i) => {
        session.setValue('/s0/f2', `v${i}`);
        session.validate();
      },
      size >= 1000 ? 20 : 60,
      3,
    );
    const insert = time(() => {
      session.insertItem('/rows', { qty: 1, price: 1 });
      session.removeItem(`/rows/${ROWS}`);
    }, 100);
    const fieldState = time(() => session.field('/s0/f5'), 300);

    results.push({
      fields: plan.nodes.length,
      requestedFields: size,
      derivations: plan.derivations.length,
      controls: [...plan.controlsByNode.values()].reduce((n, l) => n + l.length, 0),
      compileMs: compile,
      openMs: open,
      sessionHeapKB,
      keystrokeAnnotatedFlagMs: keyFlag,
      keystrokeIsolatedTextMs: keyText,
      keystrokeRowComputedMs: keyRow,
      ruleToggleMs: toggleRule,
      writePlusFullValidationMs: validate,
      arrayInsertRemoveMs: insert,
      fieldStateReadMs: fieldState,
    });
    session.dispose();
    onProgress?.(size);
  }
  return results;
}

/** The text table bench.mjs prints, shared so Node and every browser report in the same layout. */
export function formatTable(results) {
  const fmt = (s) => `${s.p50.toFixed(3)} / ${s.p95.toFixed(3)}`;
  const rows = [
    ['plan nodes', (r) => String(r.fields)],
    ['derivations', (r) => String(r.derivations)],
    ['compile', (r) => fmt(r.compileMs)],
    ['open session', (r) => fmt(r.openMs)],
    ['keystroke: annotated flag (feeds 2 counts + verdict)', (r) => fmt(r.keystrokeAnnotatedFlagMs)],
    ['keystroke: isolated text field', (r) => fmt(r.keystrokeIsolatedTextMs)],
    ['keystroke: row qty (row total + sum)', (r) => fmt(r.keystrokeRowComputedMs)],
    ['rule toggle (section SHOW)', (r) => fmt(r.ruleToggleMs)],
    ['write + full validation', (r) => fmt(r.writePlusFullValidationMs)],
    ['array insert + remove', (r) => fmt(r.arrayInsertRemoveMs)],
    ['field state read', (r) => fmt(r.fieldStateReadMs)],
    ['session heap, avg of 20 (KB)', (r) => (r.sessionHeapKB == null ? 'n/a' : String(r.sessionHeapKB))],
  ];
  const header = ['', ...results.map((r) => `${r.requestedFields} fields`)];
  const table = [header, ...rows.map(([label, f]) => [label, ...results.map(f)])];
  const widths = header.map((_, c) => Math.max(...table.map((row) => row[c].length)));
  return table.map((row) => row.map((cell, c) => cell.padEnd(widths[c])).join('  ')).join('\n');
}
