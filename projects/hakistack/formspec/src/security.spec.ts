import { describe, expect, it } from 'vitest';

import { createFormSessionSync } from './engine/create.js';
import { toFrozenJson } from './json.js';
import { compileForm } from './plan/compile.js';
import { parsePointer, setAt } from './pointer.js';
import { isSuspiciousPattern } from './security.js';

describe('untrusted input', () => {
  it.each(['(a+)+$', '(a|aa)*', '(\\w*)+x', '(x+x+)+y', '(a{1,})+', '(a)\\1'])('flags catastrophic pattern %s', (p) => {
    expect(isSuspiciousPattern(p)).toBe(true);
  });

  it.each(['^[a-z]+$', '^\\d{5}(-\\d{4})?$', '^(ab)+$', '[(a+)+]', '^\\+?[0-9 ()-]{7,20}$'])('accepts ordinary pattern %s', (p) => {
    expect(isSuspiciousPattern(p)).toBe(false);
  });

  it('refuses schemas with unsafe or oversized patterns unless trusted', () => {
    const schema = { type: 'object', properties: { a: { type: 'string', pattern: '(a+)+$' } } };
    expect(compileForm({ schema }).diagnostics.map((d) => d.code)).toContain('UNSAFE_PATTERN');
    expect(compileForm({ schema, trust: { allowSuspiciousPatterns: true } }).diagnostics).toEqual([]);
    const long = { type: 'string', pattern: 'a'.repeat(2000) };
    expect(compileForm({ schema: long }).diagnostics.map((d) => d.code)).toContain('LIMIT_EXCEEDED');
  });

  it('drops __proto__ keys from schemas, UI schemas and data', () => {
    const evil = JSON.parse('{"type":"object","properties":{"a":{"type":"string"}},"__proto__":{"polluted":true}}');
    const plan = compileForm({ schema: evil });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    const s = createFormSessionSync(plan, { data: JSON.parse('{"a":"x","__proto__":{"polluted":true}}') });
    expect(Object.keys(s.data as object)).toEqual(['a']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('rejects forbidden pointer segments everywhere', () => {
    for (const p of ['/__proto__', '/a/constructor', '/prototype']) expect(() => parsePointer(p)).toThrow();
    expect(() => setAt({}, ['__proto__', 'x'], 1, () => 'object')).toThrow();
  });

  it('bounds recursion: schema bombs and deeply nested data', () => {
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 100; i++) deep = { type: 'object', properties: { n: deep } };
    expect(compileForm({ schema: deep }).diagnostics.map((d) => d.code)).toContain('LIMIT_EXCEEDED');
    let data: unknown = 1;
    for (let i = 0; i < 100; i++) data = [data];
    expect(() => toFrozenJson(data, 64)).toThrow(RangeError);
  });

  it('bounds $ref chains', () => {
    const defs: Record<string, unknown> = {};
    for (let i = 0; i < 50; i++) defs[`d${i}`] = { $ref: `#/$defs/d${i + 1}` };
    defs['d50'] = { type: 'string' };
    const plan = compileForm({ schema: { $defs: defs, type: 'object', properties: { a: { $ref: '#/$defs/d0' } } } });
    expect(plan.diagnostics.map((d) => d.code)).toContain('LIMIT_EXCEEDED');
  });

  it('never executes strings: a "function-like" value is just data', () => {
    const s = createFormSessionSync(
      { schema: { type: 'object', properties: { a: { type: 'string' }, b: { 'x-computed': { concat: ['alert(1)', { ref: '/a' }] } } } } },
      { data: { a: '; process.exit()' } },
    );
    expect(s.get('/b')).toBe('alert(1); process.exit()');
  });
});
