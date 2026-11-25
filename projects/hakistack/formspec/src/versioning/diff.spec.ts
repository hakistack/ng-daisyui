import { describe, expect, it } from 'vitest';

import type { FormManifest, JsonSchemaObject } from '../contracts.js';
import { diffContracts, suggestRenames, type ContractChange } from './diff.js';

const schema = (properties: Record<string, unknown>, required: string[] = [], extra: Record<string, unknown> = {}) =>
  ({ type: 'object', properties, required, ...extra }) as JsonSchemaObject;

const find = (changes: readonly ContractChange[], kind: string, pointer: string, keyword?: string) =>
  changes.find((c) => c.kind === kind && c.pointer === pointer && (keyword === undefined || c.keyword === keyword));

describe('diffContracts', () => {
  it('reports nothing for identical contracts', () => {
    const s = schema({ a: { type: 'string' } });
    const d = diffContracts({ schema: s }, { schema: s });
    expect(d.changes).toEqual([]);
    expect(d.breaking).toBe(false);
    expect(d.summary).toEqual({ added: 0, removed: 0, renamed: 0, changed: 0 });
  });

  it('classifies additions and removals', () => {
    const from = schema({ a: { type: 'string' }, gone: { type: 'object', properties: { x: { type: 'string' } } } });
    const to = schema({ a: { type: 'string' }, opt: { type: 'string' }, req: { type: 'string', title: 'Req' } }, ['req']);
    const d = diffContracts({ schema: from }, { schema: to });
    expect(find(d.changes, 'removed', '/gone')).toMatchObject({ breaking: true });
    // only the top-most removed location is reported
    expect(find(d.changes, 'removed', '/gone/x')).toBeUndefined();
    expect(find(d.changes, 'added', '/opt')).toMatchObject({ breaking: false });
    expect(find(d.changes, 'added', '/req')).toMatchObject({ breaking: true, to: { types: ['string'], title: 'Req', required: true } });
    expect(d.summary).toEqual({ added: 2, removed: 1, renamed: 0, changed: 0 });
    expect(d.breaking).toBe(true);
  });

  it('non-breaking changes: optional additions, relaxed constraints, widened types, dropped requirement', () => {
    const from = schema(
      {
        n: { type: 'integer', minimum: 1, maximum: 10 },
        s: { type: 'string', maxLength: 5, pattern: '^a' },
        e: { enum: ['a', 'b'] },
        m: { type: 'number', multipleOf: 0.5 },
      },
      ['n'],
    );
    const to = schema({
      n: { type: 'number', minimum: 0 },
      s: { type: 'string', maxLength: 10 },
      e: { enum: ['a', 'b', 'c'] },
      m: { type: 'number', multipleOf: 0.25 },
      extra: { type: 'boolean' },
    });
    const d = diffContracts({ schema: from }, { schema: to });
    expect(d.breaking).toBe(false);
    expect(find(d.changes, 'type-changed', '/n')).toMatchObject({ from: ['integer'], to: ['number'], breaking: false });
    expect(find(d.changes, 'required-changed', '/n')).toMatchObject({ breaking: false });
    expect(find(d.changes, 'constraint-changed', '/n', 'minimum')).toMatchObject({ from: 1, to: 0, breaking: false });
    expect(find(d.changes, 'constraint-changed', '/n', 'maximum')).toMatchObject({ breaking: false });
    expect(find(d.changes, 'constraint-changed', '/s', 'pattern')).toMatchObject({ breaking: false });
    expect(find(d.changes, 'constraint-changed', '/e', 'enum')).toMatchObject({ breaking: false });
    expect(find(d.changes, 'constraint-changed', '/m', 'multipleOf')).toMatchObject({ breaking: false });
  });

  it('breaking changes: narrowed type, newly required, tightened bounds, enum value removed, pattern/format added', () => {
    const from = schema({
      n: { type: 'number', minimum: 0 },
      s: { type: 'string' },
      e: { type: 'string', enum: ['a', 'b'] },
      t: { type: ['string', 'null'] },
      ro: { type: 'string' },
      list: { type: 'array', items: { type: 'string' } },
    });
    const to = schema(
      {
        n: { type: 'integer', minimum: 5 },
        s: { type: 'string', pattern: '^[a-z]+$', format: 'email', maxLength: 20 },
        e: { type: 'string', enum: ['a'] },
        t: { type: 'string' },
        ro: { type: 'string', readOnly: true },
        list: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true },
      },
      ['s'],
    );
    const d = diffContracts({ schema: from }, { schema: to });
    expect(d.breaking).toBe(true);
    expect(find(d.changes, 'type-changed', '/n')?.breaking).toBe(true);
    expect(find(d.changes, 'type-changed', '/t')?.breaking).toBe(true);
    expect(find(d.changes, 'required-changed', '/s')?.breaking).toBe(true);
    expect(find(d.changes, 'constraint-changed', '/n', 'minimum')?.breaking).toBe(true);
    for (const k of ['pattern', 'format', 'maxLength']) expect(find(d.changes, 'constraint-changed', '/s', k)?.breaking).toBe(true);
    expect(find(d.changes, 'constraint-changed', '/e', 'enum')).toMatchObject({ breaking: true, reason: 'Enum values removed: "b"' });
    expect(find(d.changes, 'constraint-changed', '/ro', 'readOnly')?.breaking).toBe(true);
    expect(find(d.changes, 'constraint-changed', '/list', 'minItems')?.breaking).toBe(true);
    expect(find(d.changes, 'constraint-changed', '/list', 'uniqueItems')?.breaking).toBe(true);
    expect(d.changes.every((c) => c.breaking)).toBe(true);
  });

  it('diffs template locations inside arrays', () => {
    const from = schema({ items: { type: 'array', items: { type: 'object', properties: { qty: { type: 'number', maximum: 100 } } } } });
    const to = schema({ items: { type: 'array', items: { type: 'object', properties: { qty: { type: 'number', maximum: 50 } } } } });
    const d = diffContracts({ schema: from }, { schema: to });
    expect(d.changes).toEqual([
      expect.objectContaining({ kind: 'constraint-changed', pointer: '/items/*/qty', keyword: 'maximum', breaking: true }),
    ]);
  });

  it('computed changes: becoming computed breaks, becoming writable or a new formula does not', () => {
    const from = schema({
      a: { type: 'number' },
      b: { type: 'number' },
      c: { type: 'number', 'x-computed': { mul: [{ ref: '/a' }, 2] } },
      d: { type: 'number', 'x-computed': { add: [{ ref: '/a' }, 1] } },
    });
    const to = schema({
      a: { type: 'number' },
      b: { type: 'number', 'x-computed': { add: [{ ref: '/a' }, 1] } },
      c: { type: 'number' },
      d: { type: 'number', 'x-computed': { add: [{ ref: '/a' }, 2] } },
    });
    const d = diffContracts({ schema: from }, { schema: to });
    expect(d.diagnostics).toEqual([]);
    expect(find(d.changes, 'computed-changed', '/b')?.breaking).toBe(true);
    expect(find(d.changes, 'computed-changed', '/c')?.breaking).toBe(false);
    expect(find(d.changes, 'computed-changed', '/d')?.breaking).toBe(false);
  });

  it('data rule changes by rule id', () => {
    const rule = (id: string, max: number, message = 'too big') => ({ id, assert: { '<=': [{ ref: '/a' }, max] }, message });
    const from = schema({ a: { type: 'number' } }, [], {
      'x-rules': [rule('keep', 10), rule('msg', 10), rule('gone', 1), rule('changed', 5)],
    });
    const to = schema({ a: { type: 'number' } }, [], {
      'x-rules': [rule('keep', 10), rule('msg', 10, 'way too big'), rule('changed', 3), rule('new', 7)],
    });
    const d = diffContracts({ schema: from }, { schema: to });
    const rules = d.changes.filter((c) => c.kind === 'rule-changed').map((c) => [c.keyword, c.breaking]);
    expect(rules).toEqual([
      ['msg', false],
      ['gone', false],
      ['changed', true],
      ['new', true],
    ]);
  });

  it('UI rule changes by control scope are reported as non-breaking', () => {
    const s = schema({ a: { type: 'boolean' }, b: { type: 'string' }, c: { type: 'string' } });
    const ui = (b: unknown, c?: unknown) => ({
      type: 'VerticalLayout',
      elements: [
        { type: 'Control', scope: '#/properties/a' },
        { type: 'Control', scope: '#/properties/b', rule: b },
        c ? { type: 'Control', scope: '#/properties/c', rule: c } : { type: 'Control', scope: '#/properties/c' },
      ],
    });
    const show = { effect: 'SHOW', condition: { scope: '#/properties/a', schema: { const: true } } };
    const hide = { effect: 'HIDE', condition: { scope: '#/properties/a', schema: { const: true } } };
    const d = diffContracts({ schema: s, uiSchema: ui(show) }, { schema: s, uiSchema: ui(hide, show) });
    expect(d.changes.map((c) => [c.kind, c.pointer, c.breaking])).toEqual([
      ['ui-rule-changed', '/b', false],
      ['ui-rule-changed', '/c', false],
    ]);
    expect(d.breaking).toBe(false);
  });

  it('declared rename/move operations turn removed+added into renamed', () => {
    const from = schema({
      phone: { type: 'string', maxLength: 20 },
      address: { type: 'object', properties: { street: { type: 'string' } } },
      legacy: { type: 'string' },
      rows: { type: 'array', items: { type: 'object', properties: { qty: { type: 'integer' } } } },
    });
    const to: FormManifest = {
      formspec: '1',
      id: 'acme.contact',
      version: '2.0.0',
      schema: schema({
        contact: { type: 'object', properties: { phone: { type: 'string', maxLength: 10 } } },
        location: { type: 'object', properties: { street: { type: 'string' } } },
        rows: { type: 'array', items: { type: 'object', properties: { quantity: { type: 'integer' } } } },
      }),
      migratesFrom: {
        version: '1.0.0',
        operations: [
          { op: 'move', from: '/phone', to: '/contact/phone' },
          { op: 'rename', from: '/address', to: '/location' },
          { op: 'remove', path: '/legacy' },
          { op: 'rename', from: '/rows/*/qty', to: '/rows/*/quantity' },
        ],
      },
    };
    const d = diffContracts({ schema: from }, to);
    expect(d.changes.filter((c) => c.kind === 'renamed').map((c) => [c.from, c.to])).toEqual([
      ['/phone', '/contact/phone'],
      ['/address', '/location'],
      ['/rows/*/qty', '/rows/*/quantity'],
    ]);
    // the subtree follows the rename without noise
    expect(d.changes.some((c) => c.pointer === '/location/street')).toBe(false);
    expect(find(d.changes, 'removed', '/legacy')).toMatchObject({ declared: true, breaking: true });
    expect(find(d.changes, 'constraint-changed', '/contact/phone', 'maxLength')?.breaking).toBe(true);
    expect(find(d.changes, 'added', '/contact')).toMatchObject({ breaking: false });
    expect(d.changes.some((c) => c.kind === 'removed' && c.pointer === '/phone')).toBe(false);
    expect(d.summary.renamed).toBe(3);
  });
});

describe('suggestRenames', () => {
  it('suggests (never applies) renames for removed/added pairs with the same type and title or key', () => {
    const from = schema({ tel: { type: 'string', title: 'Phone' }, zip: { type: 'string' }, n: { type: 'number', title: 'N' } });
    const to = schema({
      phone: { type: 'string', title: 'Phone' },
      address: { type: 'object', properties: { zip: { type: 'string' } } },
      m: { type: 'string', title: 'N' },
    });
    const d = diffContracts({ schema: from }, { schema: to });
    const suggestions = suggestRenames(d);
    expect(suggestions).toEqual([
      { from: '/tel', to: '/phone', reason: 'Same type and title "Phone"', operation: { op: 'rename', from: '/tel', to: '/phone' } },
    ]);
    // `zip` moved into a new parent: the added root is /address, so no candidate at /address/zip
    expect(d.changes.filter((c) => c.kind === 'removed').length).toBe(3);
  });

  it('matches by property name when titles are absent', () => {
    const from = schema({ a: { type: 'object', properties: {} }, zip: { type: 'string' } });
    const to = schema({ a: { type: 'object', properties: { zip: { type: 'string' } } } });
    const s = suggestRenames(diffContracts({ schema: from }, { schema: to }));
    expect(s).toEqual([expect.objectContaining({ from: '/zip', to: '/a/zip', operation: { op: 'move', from: '/zip', to: '/a/zip' } })]);
  });
});
