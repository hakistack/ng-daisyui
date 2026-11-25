import { describe, expect, it } from 'vitest';

import type { JsonSchemaObject, MigrationOperation } from '../contracts.js';
import { compileForm } from '../plan/compile.js';
import type { FormSnapshot } from '../session/session.js';
import { convertValue, migrateData, migrateSnapshot } from './migrate.js';

const target: JsonSchemaObject = {
  type: 'object',
  properties: {
    contact: { type: 'object', properties: { phone: { type: 'string' } } },
    age: { type: 'integer' },
    newsletter: { type: 'boolean', default: false },
    rows: { type: 'array', items: { type: 'object', properties: { quantity: { type: 'integer' } } } },
  },
};

const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
};

describe('migrateData', () => {
  it('applies rename/move/remove/add/convert in order without mutating the input', () => {
    const input = deepFreeze({ phone: '555', age: '42', legacy: 'x', rows: [{ qty: 1 }, { qty: 2 }] });
    const ops: MigrationOperation[] = [
      { op: 'move', from: '/phone', to: '/contact/phone' },
      { op: 'remove', path: '/legacy' },
      { op: 'convert', path: '/age', to: 'integer' },
      { op: 'rename', from: '/rows/*/qty', to: '/rows/*/quantity' },
      { op: 'add', path: '/newsletter' },
    ];
    const { data, report } = migrateData(input, ops, { to: { schema: target } });
    expect(data).toEqual({ contact: { phone: '555' }, age: 42, rows: [{ quantity: 1 }, { quantity: 2 }], newsletter: false });
    expect(input).toEqual({ phone: '555', age: '42', legacy: 'x', rows: [{ qty: 1 }, { qty: 2 }] });
    expect(Object.isFrozen(data)).toBe(true);
    expect(report.renamed).toEqual([
      { from: '/phone', to: '/contact/phone' },
      { from: '/rows/1/qty', to: '/rows/1/quantity' },
      { from: '/rows/0/qty', to: '/rows/0/quantity' },
    ]);
    expect(report.removed).toEqual(['/legacy']);
    expect(report.added).toEqual(['/newsletter']);
    expect(report.converted).toEqual([{ pointer: '/age', from: '42', to: 42, lossy: false }]);
    expect(report.potentialDataLoss).toEqual([]);
    expect(report.manualDecisions).toEqual([]);
    expect(report.validation).toEqual([]);
  });

  it('keeps data at locations the target lacks and reports it as potential data loss', () => {
    const { data, report } = migrateData({ age: 3, oldField: 'keep me', rows: [{ quantity: 1, note: 'n' }] }, [], {
      to: { schema: target },
    });
    expect(data).toEqual({ age: 3, oldField: 'keep me', rows: [{ quantity: 1, note: 'n' }] });
    expect(report.potentialDataLoss).toEqual([
      { pointer: '/oldField', reason: 'The target contract has no such location' },
      { pointer: '/rows/0/note', reason: 'The target contract has no such location' },
    ]);
  });

  it('strict conversion refuses lossy steps; lenient performs them and records the loss', () => {
    const data = { a: '12.5', b: 3.7, c: 'yes', d: '12345678901234567890', e: ' 7 ' };
    const ops: MigrationOperation[] = [
      { op: 'convert', path: '/a', to: 'integer' },
      { op: 'convert', path: '/b', to: 'integer' },
      { op: 'convert', path: '/c', to: 'boolean' },
      { op: 'convert', path: '/d', to: 'number' },
      { op: 'convert', path: '/e', to: 'number' },
    ];
    const schema = { type: 'object' };
    const strict = migrateData(data, ops, { to: { schema } });
    expect(strict.data).toEqual(data);
    expect(strict.report.converted).toEqual([]);
    expect(strict.report.manualDecisions.map((m) => m.pointer)).toEqual(['/a', '/b', '/c', '/d', '/e']);

    const lenient = migrateData(data, ops, { to: { schema }, mode: 'lenient' });
    expect(lenient.data).toEqual({ a: 13, b: 4, c: true, d: 12345678901234567000, e: 7 });
    expect(lenient.report.converted.map((c) => [c.pointer, c.lossy])).toEqual([
      ['/a', true],
      ['/b', true],
      ['/c', true],
      ['/d', true],
      ['/e', true],
    ]);
    expect(lenient.report.potentialDataLoss.map((p) => p.pointer)).toEqual(['/a', '/b', '/c', '/d', '/e']);
  });

  it('operation-level mode overrides the default', () => {
    const { data, report } = migrateData({ b: 2.5 }, [{ op: 'convert', path: '/b', to: 'integer', mode: 'lenient' }], {
      to: { schema: true },
    });
    expect(data).toEqual({ b: 3 });
    expect(report.converted[0].lossy).toBe(true);
  });

  it('never overwrites: conflicting targets and blocked paths become manual decisions', () => {
    const { data, report } = migrateData(
      { a: 1, b: 2, c: 3, s: 'scalar' },
      [
        { op: 'rename', from: '/a', to: '/b' },
        { op: 'move', from: '/c', to: '/s/inner' },
        { op: 'add', path: '/s/x', value: 1 },
      ],
      { to: { schema: true } },
    );
    expect(data).toEqual({ a: 1, b: 2, c: 3, s: 'scalar' });
    expect(report.manualDecisions.map((m) => m.pointer)).toEqual(['/a', '/c', '/s/x']);
  });

  it('flags required additions without a value', () => {
    const schema = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] };
    const { report } = migrateData({}, [{ op: 'add', path: '/id' }], { to: { schema } });
    expect(report.manualDecisions).toEqual([{ pointer: '/id', reason: 'Required location added without a value or schema default' }]);
    expect(report.validation).toEqual([expect.objectContaining({ pointer: '/id', keyword: 'required' })]);
  });

  it('validates against the target (formats are annotations)', () => {
    const schema = { type: 'object', properties: { email: { type: 'string', format: 'email' }, n: { type: 'integer' } } };
    const { report } = migrateData({ email: 'not-an-email', n: 'x' }, [], { to: compileForm({ schema }) });
    expect(report.validation.map((v) => [v.pointer, v.keyword])).toEqual([['/n', 'type']]);
  });

  it('refuses prototype-pollution pointers before touching data', () => {
    const attempts: MigrationOperation[][] = [
      [{ op: 'rename', from: '/a', to: '/__proto__/polluted' }],
      [{ op: 'move', from: '/a', to: '/constructor/prototype/polluted' }],
      [{ op: 'add', path: '/__proto__/polluted', value: true }],
      [{ op: 'convert', path: '/prototype', to: 'string' }],
      [{ op: 'remove', path: '/a/~0/__proto__' }],
    ];
    for (const ops of attempts) {
      expect(() => migrateData({ a: 1 }, ops, { to: { schema: true } })).toThrow(expect.objectContaining({ code: 'FORBIDDEN_PATH' }));
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect((Object.prototype as unknown as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('ignores __proto__ in data and skips forbidden keys matched by wildcards', () => {
    const input = JSON.parse('{"m":{"__proto__":{"polluted":1},"constructor":"c","ok":"1"}}');
    const { data, report } = migrateData(input, [{ op: 'convert', path: '/m/*', to: 'number' }], { to: { schema: true } });
    expect(data).toEqual({ m: { constructor: 'c', ok: 1 } });
    expect(report.manualDecisions).toEqual([
      { pointer: '/m/constructor', reason: 'Member "constructor" cannot be addressed and was skipped' },
    ]);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('rejects malformed operations and targets with compile errors', () => {
    expect(() => migrateData({}, [{ op: 'rename', from: 'a', to: '/b' }], { to: { schema: true } })).toThrow(
      expect.objectContaining({ code: 'INVALID_POINTER' }),
    );
    expect(() => migrateData({}, [{ op: 'nope' } as never], { to: { schema: true } })).toThrow(
      expect.objectContaining({ code: 'INVALID_MANIFEST' }),
    );
    expect(() => migrateData({}, [], { to: { schema: 'nope' } })).toThrow(expect.objectContaining({ code: 'INVALID_SCHEMA' }));
  });

  it('creates array containers from the target plan when moving into arrays', () => {
    const schema = { type: 'object', properties: { list: { type: 'array', items: { type: 'string' } } } };
    const { data } = migrateData({ first: 'x' }, [{ op: 'move', from: '/first', to: '/list/0' }], { to: { schema } });
    expect(data).toEqual({ list: ['x'] });
  });
});

describe('convertValue', () => {
  it('lossless conversions pass in strict mode', () => {
    expect(convertValue(12, 'string', 'strict')).toEqual({ ok: true, value: '12', lossy: false });
    expect(convertValue('12', 'number', 'strict')).toEqual({ ok: true, value: 12, lossy: false });
    expect(convertValue('12.50', 'number', 'strict')).toEqual({ ok: true, value: 12.5, lossy: false });
    expect(convertValue('1e3', 'integer', 'strict')).toEqual({ ok: true, value: 1000, lossy: false });
    expect(convertValue(3, 'integer', 'strict')).toEqual({ ok: true, value: 3, lossy: false });
    expect(convertValue('true', 'boolean', 'strict')).toEqual({ ok: true, value: true, lossy: false });
    expect(convertValue(0, 'boolean', 'strict')).toEqual({ ok: true, value: false, lossy: false });
    expect(convertValue('a', 'array', 'strict')).toEqual({ ok: true, value: ['a'], lossy: false });
  });

  it('refuses what has no faithful conversion', () => {
    expect(convertValue('0.1x', 'number', 'lenient').ok).toBe(false);
    expect(convertValue(null, 'string', 'lenient').ok).toBe(false);
    expect(convertValue({ a: 1 }, 'object', 'lenient')).toEqual({ ok: true, value: { a: 1 }, lossy: false });
    expect(convertValue([1], 'object', 'lenient').ok).toBe(false);
    expect(convertValue(true, 'number', 'strict').ok).toBe(false);
    expect(convertValue({ a: 1 }, 'string', 'strict').ok).toBe(false);
    expect(convertValue({ a: 1 }, 'string', 'lenient')).toMatchObject({ ok: true, value: '{"a":1}', lossy: true });
  });
});

describe('migrateSnapshot', () => {
  it('migrates data and initial, follows renames in touched and stamps the new plan hash', () => {
    const plan = compileForm({ schema: target });
    const snapshot: FormSnapshot = {
      format: 'formspec-session/1',
      planHash: 'old',
      data: { phone: '1', age: 3, gone: true },
      initial: { phone: '0' },
      touched: ['/age', '/gone', '/phone'],
    };
    const { snapshot: next, report } = migrateSnapshot(snapshot, [{ op: 'move', from: '/phone', to: '/contact/phone' }], {
      to: plan,
      toPlanHash: plan.hash,
    });
    expect(next).toEqual({
      format: 'formspec-session/1',
      planHash: plan.hash,
      data: { contact: { phone: '1' }, age: 3, gone: true },
      initial: { contact: { phone: '0' } },
      touched: ['/age', '/contact/phone'],
    });
    expect(Object.isFrozen(next)).toBe(true);
    expect(report.potentialDataLoss).toEqual([{ pointer: '/gone', reason: 'The target contract has no such location' }]);
    expect(snapshot.data).toEqual({ phone: '1', age: 3, gone: true });
  });

  it('refuses mismatched plan hashes and non-snapshots', () => {
    const plan = compileForm({ schema: target });
    const snap: FormSnapshot = { format: 'formspec-session/1', planHash: 'x', data: null, initial: null, touched: [] };
    expect(() => migrateSnapshot(snap, [], { to: plan, toPlanHash: 'other' })).toThrow(
      expect.objectContaining({ code: 'INVALID_SNAPSHOT' }),
    );
    expect(() => migrateSnapshot({} as FormSnapshot, [], { to: plan, toPlanHash: plan.hash })).toThrow(
      expect.objectContaining({ code: 'INVALID_SNAPSHOT' }),
    );
  });
});
