import { describe, expect, it, vi } from 'vitest';

import type { JsonSchemaObject, UiSchema } from '../contracts.js';
import { createFormSession, createFormSessionSync } from '../engine/create.js';
import { compileForm } from '../plan/compile.js';

const invoice: JsonSchemaObject = {
  type: 'object',
  properties: {
    customer: { type: 'string', minLength: 2 },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          qty: { type: 'number', minimum: 0, default: 1 },
          price: { type: 'number' },
          total: { type: 'number', 'x-computed': { round: [{ mul: [{ ref: '1/qty' }, { ref: '1/price' }] }, 2] } },
        },
      },
    },
    subtotal: { type: 'number', 'x-computed': { sum: { path: '/items/*/total' } } },
    taxRate: { type: 'number', default: 0.16 },
    tax: { type: 'number', 'x-computed': { round: [{ mul: [{ ref: '/subtotal' }, { ref: '/taxRate' }] }, 2] } },
    grand: { type: 'number', 'x-computed': { add: [{ ref: '/subtotal' }, { ref: '/tax' }] } },
  },
  required: ['customer'],
};

describe('FormSession — computed values', () => {
  it('computes on open, recomputes incrementally and chains computed values in order', () => {
    const s = createFormSessionSync(
      { schema: invoice },
      {
        data: {
          customer: 'Acme',
          items: [
            { qty: 2, price: 10 },
            { qty: 1, price: 5.5 },
          ],
        },
      },
    );
    expect(s.get('/items/0/total')).toBe(20);
    expect(s.get('/subtotal')).toBe(25.5);
    expect(s.get('/tax')).toBe(4.08);
    expect(s.get('/grand')).toBe(29.58);

    const res = s.setValue('/items/1/qty', 3);
    expect(res.ok).toBe(true);
    expect(res.changed).toEqual(['/items/1/qty', '/items/1/total', '/subtotal', '/tax', '/grand']);
    expect(s.get('/grand')).toBe(42.34);
  });

  it('only recomputes the row that changed for row-bound expressions', () => {
    const s = createFormSessionSync(
      { schema: invoice },
      {
        data: {
          customer: 'Acme',
          items: [
            { qty: 1, price: 1 },
            { qty: 1, price: 2 },
            { qty: 1, price: 3 },
          ],
        },
      },
    );
    const res = s.setValue('/items/2/price', 4);
    expect(res.changed.filter((p) => p.endsWith('/total'))).toEqual(['/items/2/total']);
  });

  it('handles array insertion, removal and move with defaults for new items', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme', items: [] } });
    s.insertItem('/items');
    expect(s.get('/items/0')).toEqual({ qty: 1 });
    s.setValue('/items/0/price', 10);
    s.insertItem('/items', { qty: 2, price: 1 });
    expect(s.get('/subtotal')).toBe(12);
    s.moveItem('/items', 1, 0);
    expect(s.get('/items/0/total')).toBe(2);
    s.removeItem('/items/1');
    expect(s.get('/subtotal')).toBe(2);
    expect(s.get('/items/1')).toBeUndefined();
  });

  it('rejects writes to computed and read-only locations, unknown paths and pollution attempts', () => {
    const s = createFormSessionSync(
      { schema: { ...invoice, properties: { ...invoice.properties, id: { type: 'string', readOnly: true } } } },
      { data: { customer: 'Acme' } },
    );
    expect(s.setValue('/subtotal', 1).diagnostics[0].code).toBe('COMPUTED_FIELD');
    expect(s.setValue('/items/0/total', 1).diagnostics[0].code).toBe('COMPUTED_FIELD');
    expect(s.setValue('/id', 'x').diagnostics[0].code).toBe('READ_ONLY');
    expect(s.setValue('/id', 'x', { force: true }).ok).toBe(true);
    expect(s.setValue('/nope', 1).diagnostics[0].code).toBe('UNKNOWN_PATH');
    expect(s.setValue('/__proto__/polluted', 1).diagnostics[0].code).toBe('FORBIDDEN_PATH');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('transactions are all-or-nothing', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme', items: [{ qty: 1, price: 1 }] } });
    const before = s.data;
    const res = s.transaction((tx) => {
      tx.setValue('/customer', 'Other');
      tx.setValue('/subtotal', 99);
    });
    expect(res.ok).toBe(false);
    expect(s.data).toBe(before);
  });

  it('exposes frozen data and never leaks internal mutable state', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme', items: [{ qty: 1, price: 1 }] } });
    const data = s.data as Record<string, unknown>;
    expect(Object.isFrozen(data)).toBe(true);
    expect(Object.isFrozen(data['items'])).toBe(true);
    expect(() => {
      (data as { customer: string }).customer = 'hacked';
    }).toThrow();
  });

  it('tracks dirty and touched state, and resets to the opened state', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme' } });
    expect(s.dirty).toBe(false);
    s.setValue('/customer', 'Beta');
    s.touch('/customer');
    expect(s.dirty).toBe(true);
    expect(s.field('/customer')).toMatchObject({ dirty: true, touched: true });
    s.reset();
    expect(s.get('/customer')).toBe('Acme');
    expect(s.field('/customer')).toMatchObject({ dirty: false, touched: false });
  });

  it('notifies subscribers once per transaction', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme', items: [{ qty: 1, price: 1 }] } });
    const listener = vi.fn();
    s.subscribe(listener);
    s.patch({ '/items/0/qty': 2, '/items/0/price': 3 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].changed).toEqual(expect.arrayContaining(['/items/0/qty', '/items/0/price', '/grand']));
  });

  it('snapshot / restore round-trips and refuses snapshots of another contract', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { customer: 'Acme', items: [{ qty: 1, price: 1 }] } });
    s.setValue('/items/0/qty', 5);
    s.touch('/items/0/qty');
    const snap = JSON.parse(JSON.stringify(s.snapshot()));
    const t = createFormSessionSync({ schema: invoice });
    t.restore(snap);
    expect(t.fingerprint()).toBe(s.fingerprint());
    expect(t.isTouched('/items/0/qty')).toBe(true);
    expect(t.dirty).toBe(true);
    const other = createFormSessionSync({ schema: { type: 'object', properties: { x: { type: 'string' } } } });
    expect(() => other.restore(snap)).toThrow(/different form contract/);
  });

  it('reports runtime problems instead of producing silent wrong values', () => {
    const s = createFormSessionSync({
      schema: {
        type: 'object',
        properties: {
          a: { type: 'number' },
          b: { type: 'number' },
          r: { type: 'number', 'x-computed': { div: [{ ref: '/a' }, { ref: '/b' }] } },
        },
      },
    });
    s.patch({ '/a': 1, '/b': 0 });
    expect(s.get('/r')).toBeUndefined();
    expect(s.diagnostics.map((d) => d.code)).toContain('DIVISION_BY_ZERO');
  });

  it('refuses to open a form with compile errors', () => {
    expect(() => createFormSessionSync({ schema: { type: 'object', properties: { a: { 'x-computed': { ref: '/zzz' } } } } })).toThrow(
      /UNKNOWN|does not match/,
    );
  });
});

describe('FormSession — validation', () => {
  it('maps JSON Schema errors to the data location, required errors to the missing property', () => {
    const s = createFormSessionSync({ schema: invoice }, { data: { items: [{ qty: -1, price: 1 }] } });
    const result = s.validate();
    expect(result.valid).toBe(false);
    expect(result.issues.map((i) => [i.pointer, i.keyword]).sort()).toEqual([
      ['/customer', 'required'],
      ['/items/0/qty', 'minimum'],
    ]);
    expect(s.field('/customer').issues).toHaveLength(1);
  });

  it('treats format as an annotation unless assertion is requested', () => {
    const schema = { type: 'object', properties: { email: { type: 'string', format: 'email' } } };
    expect(createFormSessionSync({ schema }, { data: { email: 'nope' } }).validate().valid).toBe(true);
    const strict = createFormSessionSync({ schema }, { data: { email: 'nope' }, formats: { mode: 'assert', formats: ['email'] } });
    expect(strict.validate().issues[0]).toMatchObject({ pointer: '/email', keyword: 'format' });
  });

  it('evaluates x-rules cross-field assertions with optional guards', () => {
    const s = createFormSessionSync({
      schema: {
        type: 'object',
        properties: { start: { type: 'string' }, end: { type: 'string' } },
        'x-rules': [
          {
            id: 'range',
            when: { all: [{ ref: '/start' }, { ref: '/end' }] },
            assert: { compare: [{ ref: '/end' }, '>=', { ref: '/start' }] },
            message: 'End before start',
            path: '0/end',
          },
        ],
      },
    });
    expect(s.validate().valid).toBe(true);
    s.patch({ '/start': '2026-05-02', '/end': '2026-05-01' });
    expect(s.validate().issues).toEqual([
      expect.objectContaining({ pointer: '/end', keyword: 'x-rules', ruleId: 'range', source: 'rule' }),
    ]);
    s.setValue('/end', '2026-06-01');
    expect(s.validate().valid).toBe(true);
  });

  it('derives conditional requirements from if/then/else and dependentRequired', () => {
    const s = createFormSessionSync({
      schema: {
        type: 'object',
        properties: { country: { type: 'string' }, state: { type: 'string' }, card: { type: 'string' }, cvv: { type: 'string' } },
        if: { properties: { country: { const: 'US' } }, required: ['country'] },
        then: { required: ['state'] },
        dependentRequired: { card: ['cvv'] },
      },
    });
    expect(s.field('/state').required).toBe(false);
    s.setValue('/country', 'US');
    expect(s.field('/state').required).toBe(true);
    expect(s.validate().issues.map((i) => i.pointer)).toEqual(['/state']);
    s.setValue('/card', '4111');
    expect(s.field('/cvv').required).toBe(true);
    s.setValue('/country', 'MX');
    expect(s.field('/state').required).toBe(false);
  });
});

describe('FormSession — UI rules and hidden values', () => {
  const schema: JsonSchemaObject = {
    type: 'object',
    properties: {
      employed: { type: 'boolean' },
      employer: { type: 'string' },
      salary: { type: 'number' },
      notes: { type: 'string' },
      contacts: {
        type: 'array',
        items: { type: 'object', properties: { kind: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' } } },
      },
    },
  };
  const ui = (policy: 'keep' | 'clear' | 'exclude'): UiSchema => ({
    type: 'VerticalLayout',
    elements: [
      { type: 'Control', scope: '#/properties/employed' },
      {
        type: 'Group',
        label: 'Job',
        rule: { effect: 'SHOW', condition: { scope: '#/properties/employed', schema: { const: true } } },
        options: { hiddenValues: policy },
        elements: [
          { type: 'Control', scope: '#/properties/employer' },
          {
            type: 'Control',
            scope: '#/properties/salary',
            rule: { effect: 'DISABLE', condition: { expr: { compare: [{ ref: '/employer' }, '==', ''] } } },
          },
        ],
      },
      { type: 'Control', scope: '/notes', rule: { effect: 'READONLY', condition: { expr: { ref: '/employed' } } } },
      {
        type: 'Control',
        scope: '#/properties/contacts',
        options: {
          detail: {
            type: 'HorizontalLayout',
            elements: [
              { type: 'Control', scope: '#/properties/kind' },
              {
                type: 'Control',
                scope: '#/properties/phone',
                rule: { effect: 'SHOW', condition: { expr: { compare: [{ ref: '0/kind' }, '==', 'phone'] } } },
              },
              {
                type: 'Control',
                scope: '#/properties/email',
                rule: { effect: 'HIDE', condition: { scope: '#/properties/kind', schema: { const: 'phone' } } },
              },
            ],
          },
        },
      },
    ],
  });

  it('evaluates SHOW / DISABLE / READONLY with schema and expression conditions, cascading through layouts', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui('keep') });
    expect(s.field('/employer').visible).toBe(false);
    s.setValue('/employed', true);
    expect(s.field('/employer').visible).toBe(true);
    s.setValue('/employer', '');
    expect(s.field('/salary').enabled).toBe(false);
    s.setValue('/employer', 'Initech');
    expect(s.field('/salary').enabled).toBe(true);
    expect(s.field('/notes').readOnly).toBe(true);
    expect(s.setValue('/notes', 'x').diagnostics[0].code).toBe('READ_ONLY');
  });

  it('evaluates rules inside array item details relative to each item', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui('keep') }, { data: { contacts: [{ kind: 'phone' }, { kind: 'email' }] } });
    expect(s.field('/contacts/0/phone').visible).toBe(true);
    expect(s.field('/contacts/0/email').visible).toBe(false);
    expect(s.field('/contacts/1/phone').visible).toBe(false);
    expect(s.field('/contacts/1/email').visible).toBe(true);
    s.setValue('/contacts/1/kind', 'phone');
    expect(s.field('/contacts/1/phone').visible).toBe(true);
  });

  it('keep: hiding never touches data or validation', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui('keep') }, { data: { employed: true, employer: 'Initech' } });
    s.setValue('/employed', false);
    expect(s.get('/employer')).toBe('Initech');
    expect(s.output()).toEqual({ employed: false, employer: 'Initech' });
  });

  it('clear: values are removed when hidden', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui('clear') }, { data: { employed: true, employer: 'Initech' } });
    const res = s.setValue('/employed', false);
    expect(s.get('/employer')).toBeUndefined();
    expect(res.changed).toContain('/employer');
  });

  it('exclude: values stay in canonical data but leave the output', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui('exclude') }, { data: { employed: true, employer: 'Initech' } });
    s.setValue('/employed', false);
    expect(s.get('/employer')).toBe('Initech');
    expect(s.output()).toEqual({ employed: false });
    expect(s.output({ hidden: 'keep' })).toEqual({ employed: false, employer: 'Initech' });
  });
});

describe('FormSession — output policies', () => {
  const schema: JsonSchemaObject = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      nick: { type: ['string', 'null'] },
      age: { type: 'integer', default: 18 },
      tags: { type: 'array', items: { type: 'string' } },
      address: { type: 'object', properties: { city: { type: ['string', 'null'] } } },
      total: { type: 'number', 'x-computed': { add: [1, 1] } },
    },
  };

  it('omit keeps the canonical sparse shape', () => {
    const s = createFormSessionSync({ schema }, { data: { name: 'Ada', extra: true }, applyDefaults: false });
    expect(s.output()).toEqual({ name: 'Ada', extra: true, total: 2 });
    expect(s.output({ additional: 'drop', computed: 'exclude' })).toEqual({ name: 'Ada' });
  });

  it('null only fills locations whose type allows null', () => {
    const s = createFormSessionSync({ schema }, { data: {}, applyDefaults: false });
    expect(s.output({ empty: 'null' })).toEqual({ nick: null, total: 2 });
  });

  it('schema produces the complete shape without inventing invalid values', () => {
    const s = createFormSessionSync({ schema }, { data: {}, applyDefaults: false });
    expect(s.output({ empty: 'schema' })).toEqual({ nick: null, age: 18, tags: [], address: { city: null }, total: 2 });
    expect(s.data).toEqual({ total: 2 });
  });
});

describe('createFormSession', () => {
  it('picks the engine once and explains the choice', async () => {
    const s = await createFormSession({ schema: invoice });
    expect(s.engine).toMatchObject({ mode: 'typescript', requested: 'auto' });
    expect(s.engine.reason).toMatch(/not part of this build/);
    await expect(createFormSession({ schema: invoice }, { engine: 'wasm' })).rejects.toMatchObject({ code: 'ENGINE_UNAVAILABLE' });
  });

  it('reuses one compiled plan across sessions', async () => {
    const plan = compileForm({ schema: invoice });
    const a = await createFormSession(plan, { data: { customer: 'A' } });
    const b = await createFormSession(plan, { data: { customer: 'B' } });
    expect(a.plan).toBe(b.plan);
    expect(a.get('/customer')).toBe('A');
  });

  it('requires plugins the plan references and runs their operations', () => {
    const schema = {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number', 'x-computed': { 'x:double': [{ ref: '/a' }] } } },
    };
    const plugin = { name: 'math', version: '1.0.0', operations: { double: (args: readonly unknown[]) => (args[0] as number) * 2 } };
    const s = createFormSessionSync({ schema }, { plugins: [plugin], data: { a: 4 } });
    expect(s.get('/b')).toBe(8);
    expect(() => createFormSessionSync({ schema })).toThrow(/not registered/);
  });

  it('disposal is explicit and final', () => {
    const s = createFormSessionSync({ schema: invoice });
    s.dispose();
    expect(() => s.setValue('/customer', 'x')).toThrow(/disposed/);
  });
});
