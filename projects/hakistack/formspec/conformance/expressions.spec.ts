import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { DiagnosticCode } from '../src/diagnostics.js';
import { compileExpr } from '../src/expr/ast.js';
import { evaluate, type EvalScope } from '../src/expr/evaluate.js';
import { DEFAULT_LIMITS } from '../src/limits.js';
import { getAt, parsePointer } from '../src/pointer.js';

interface Case {
  name: string;
  data: unknown;
  base?: string;
  expr: unknown;
  expected: unknown;
  reports?: DiagnosticCode[];
}

const corpus = JSON.parse(readFileSync(new URL('./expressions.json', import.meta.url), 'utf8')) as {
  cases: Case[];
  invalid: { name: string; expr: unknown; reports: DiagnosticCode[] }[];
};

function run(c: Case): { value: unknown; reports: DiagnosticCode[] } {
  const compiled = compileExpr(c.expr, '#', { limits: DEFAULT_LIMITS });
  if (!compiled.expr) throw new Error(`Did not compile: ${JSON.stringify(compiled.diagnostics)}`);
  const reports: DiagnosticCode[] = [];
  const scope: EvalScope = {
    base: parsePointer(c.base ?? ''),
    read: (tokens) => getAt(c.data, tokens),
    select: () => [],
    plugin: () => undefined,
    report: (code) => reports.push(code),
  };
  return { value: evaluate(compiled.expr.root, scope), reports };
}

describe('expression conformance corpus (TypeScript engine)', () => {
  it.each(corpus.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { value, reports } = run(c);
    expect(value).toStrictEqual(c.expected);
    expect([...new Set(reports)].sort()).toEqual([...(c.reports ?? [])].sort());
  });

  it.each(corpus.invalid.map((c) => [c.name, c] as const))('rejects: %s', (_name, c) => {
    const res = compileExpr(c.expr, '#', { limits: DEFAULT_LIMITS });
    expect(res.expr).toBeUndefined();
    expect(res.diagnostics.map((d) => d.code)).toEqual(expect.arrayContaining(c.reports));
  });

  it('rejects non-finite literals (not representable in the portable JSON corpus)', () => {
    expect(compileExpr(Infinity, '#', { limits: DEFAULT_LIMITS }).diagnostics[0].code).toBe('INVALID_EXPRESSION');
  });

  it('enforces expression size and depth limits', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 40; i++) deep = { not: deep };
    expect(compileExpr(deep, '#', { limits: DEFAULT_LIMITS }).diagnostics[0].code).toBe('LIMIT_EXCEEDED');
    const wide = { add: Array.from({ length: 3000 }, () => 1) };
    expect(compileExpr(wide, '#', { limits: DEFAULT_LIMITS }).diagnostics[0].code).toBe('LIMIT_EXCEEDED');
  });
});
