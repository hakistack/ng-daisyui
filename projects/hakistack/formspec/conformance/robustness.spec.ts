import { describe, expect, it } from 'vitest';

import { compileExpr, compileForm, createFormSessionSync, DEFAULT_LIMITS, evaluate } from '../src/index.js';

/** Fuzz-style robustness with a deterministic PRNG: hostile JSON must yield diagnostics, never exceptions. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}

const KEYS = [
  'ref',
  'literal',
  'count',
  'sum',
  'compare',
  'lookup',
  'cases',
  'type',
  'properties',
  'items',
  '$ref',
  'x-computed',
  'x-rules',
  'required',
  'if',
  'then',
  'allOf',
  'oneOf',
  'pattern',
  '__proto__',
  'constructor',
  'prototype',
  '*',
  'when',
  'path',
  'where',
];
const STRINGS = [
  '',
  '/',
  '#',
  '#/properties/a',
  '/a/*',
  '1/a',
  'object',
  'array',
  'string',
  '(a+)+$',
  '#/$defs/x',
  'https://evil.example/x.json',
  '~',
  '😀',
];

function value(r: () => number, depth = 0): unknown {
  const k = Math.floor(r() * (depth > 4 ? 4 : 7));
  if (k === 0) return null;
  if (k === 1) return r() < 0.5;
  if (k === 2) return [0, 1, -1, 2.5, 1e300, -0][Math.floor(r() * 6)];
  if (k === 3) return STRINGS[Math.floor(r() * STRINGS.length)];
  if (k === 4) return Array.from({ length: Math.floor(r() * 4) }, () => value(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 4) + 1; i > 0; i--) o[KEYS[Math.floor(r() * KEYS.length)]] = value(r, depth + 1);
  return o;
}

describe('robustness', () => {
  it('expression compiler and evaluator never throw on arbitrary JSON', () => {
    const r = rng(42);
    for (let i = 0; i < 20_000; i++) {
      const input = value(r);
      const data = value(r);
      const res = compileExpr(input, '#', { limits: DEFAULT_LIMITS });
      if (res.expr) {
        expect(() =>
          evaluate(res.expr!.root, { base: ['a'], read: () => data, select: () => [['a']], plugin: () => undefined, report: () => {} }),
        ).not.toThrow();
      } else {
        expect(res.diagnostics.length).toBeGreaterThan(0);
      }
    }
  });

  it('form compiler never throws on arbitrary schemas and UI schemas; sessions open or refuse cleanly', () => {
    const r = rng(7);
    let opened = 0;
    for (let i = 0; i < 3_000; i++) {
      const schema = {
        type: 'object',
        properties: { a: value(r), b: value(r), list: { type: 'array', items: value(r) } },
        ...(value(r) as object),
      };
      const uiSchema = r() < 0.5 ? undefined : value(r);
      const plan = compileForm({ schema, uiSchema });
      expect(Array.isArray(plan.diagnostics)).toBe(true);
      try {
        const s = createFormSessionSync(plan, { data: value(r) });
        s.setValue('/a', value(r));
        s.validate();
        s.output({ empty: 'schema' });
        opened++;
      } catch (e) {
        expect((e as Error).name).toBe('FormspecError');
      }
    }
    expect(opened).toBeGreaterThan(10);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});
