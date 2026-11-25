/* eslint-disable @typescript-eslint/no-explicit-any -- assertions navigate untyped JSON documents */
import { describe, expect, it } from 'vitest';

import { compileForm } from '../plan/compile.js';
import { applyCommand, type Command } from './commands.js';
import { createDocument, serializeDocument, type BuilderDocument } from './document.js';
import { createBuilder } from './builder.js';
import { findReferences } from './references.js';

const fixture = (): BuilderDocument =>
  createDocument({
    schema: {
      type: 'object',
      properties: {
        customer: {
          type: 'object',
          properties: {
            first: { type: 'string' },
            last: { type: 'string' },
            full: { type: 'string', 'x-computed': { concat: [{ ref: '1/first' }, ' ', { ref: '/customer/last' }] } },
          },
          required: ['first'],
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              qty: { type: 'number' },
              price: { type: 'number' },
              total: { type: 'number', 'x-computed': { mul: [{ ref: '1/qty' }, { ref: '1/price' }] } },
            },
            required: ['qty'],
          },
        },
        subtotal: { type: 'number', 'x-computed': { sum: { path: '/items/*/total' } } },
        bigCount: { type: 'number', 'x-computed': { count: { path: '/items/*', filter: { compare: [{ ref: '0/qty' }, '>', 10] } } } },
        country: { type: 'string' },
        state: { type: 'string' },
        discount: { type: 'number' },
      },
      required: ['country'],
      dependentRequired: { discount: ['country'] },
      if: { properties: { country: { const: 'US' } }, required: ['country'] },
      then: { required: ['state'] },
      'x-rules': [
        {
          id: 'r1',
          assert: { compare: [{ ref: '0/discount' }, '<=', { ref: '/subtotal' }] },
          message: 'Discount exceeds subtotal',
          path: '0/discount',
          when: { ref: '/country' },
        },
      ],
    },
    uiSchema: {
      type: 'VerticalLayout',
      id: 'root',
      elements: [
        {
          type: 'Group',
          id: 'g-customer',
          label: 'Customer',
          elements: [
            { type: 'Control', id: 'c-first', scope: '#/properties/customer/properties/first' },
            { type: 'Control', id: 'c-last', scope: '/customer/last' },
          ],
        },
        {
          type: 'Control',
          id: 'c-items',
          scope: '#/properties/items',
          options: {
            detail: {
              type: 'VerticalLayout',
              id: 'd-items',
              elements: [
                { type: 'Control', id: 'c-qty', scope: '#/properties/qty' },
                {
                  type: 'Control',
                  id: 'c-price',
                  scope: '#/properties/price',
                  rule: { effect: 'SHOW', condition: { expr: { compare: [{ ref: '0/qty' }, '>', 0] } } },
                },
              ],
            },
          },
        },
        { type: 'Control', id: 'c-country', scope: '#/properties/country' },
        {
          type: 'Control',
          id: 'c-state',
          scope: '#/properties/state',
          rule: { effect: 'SHOW', condition: { scope: '#/properties/country', schema: { const: 'US' } } },
        },
        {
          type: 'Control',
          id: 'c-discount',
          scope: '#/properties/discount',
          rules: [{ effect: 'ENABLE', condition: { expr: { ref: '/customer/first' } } }],
        },
      ],
    },
  });

const errorsOf = (doc: BuilderDocument) =>
  compileForm({ schema: doc.schema, uiSchema: doc.uiSchema }).diagnostics.filter((d) => d.severity === 'error');

/** Serialization without UI ids and labels (they legitimately keep old names). */
const bindings = (doc: BuilderDocument) => JSON.stringify(doc, (k, v) => (k === 'id' || k === 'label' ? undefined : v));

const refs = (doc: BuilderDocument, pointer: string) =>
  findReferences(doc, pointer)
    .map((r) => `${r.kind} ${r.at} ${r.text}`)
    .sort();

function apply(doc: BuilderDocument, cmd: Command) {
  const res = applyCommand(doc, cmd);
  if (res.changed) {
    const back = applyCommand(res.doc, res.inverse);
    expect(serializeDocument(back.doc)).toBe(serializeDocument(doc));
  }
  return res;
}

describe('findReferences', () => {
  it('the fixture compiles cleanly', () => {
    expect(errorsOf(fixture())).toEqual([]);
  });

  it('finds relative computed refs, required entries, control scopes and UI rule refs', () => {
    expect(refs(fixture(), '/customer/first')).toEqual(
      [
        'computed-ref #/properties/customer/properties/full/x-computed/concat/0/ref 1/first',
        'required #/properties/customer/required/0 first',
        'control-scope c-first#/scope #/properties/customer/properties/first',
        'ui-rule-ref c-discount#/rules/0/condition/expr/ref /customer/first',
      ].sort(),
    );
  });

  it('finds array item references: relative refs, selector filters, detail scopes and detail rule refs', () => {
    const found = findReferences(fixture(), '/items/*/qty');
    expect(found.map((r) => `${r.kind} ${r.at} ${r.text}`).sort()).toEqual(
      [
        'computed-ref #/properties/items/items/properties/total/x-computed/mul/0/ref 1/qty',
        'computed-ref #/properties/bigCount/x-computed/count/filter/compare/0/ref 0/qty',
        'required #/properties/items/items/required/0 qty',
        'control-scope c-qty#/scope #/properties/qty',
        'ui-rule-ref c-price#/rule/condition/expr/compare/0/ref 0/qty',
      ].sort(),
    );
    expect(found.every((r) => r.target === '/items/*/qty')).toBe(true);
  });

  it('finds data rule refs, dependentRequired, if conditions and UI rule scopes', () => {
    expect(refs(fixture(), '/country')).toEqual(
      [
        'required #/required/0 country',
        'dependent #/dependentRequired/discount/0 country',
        'condition #/if/properties/country country',
        'condition #/if/required/0 country',
        'rule-ref #/x-rules/0/when/ref /country',
        'control-scope c-country#/scope #/properties/country',
        'ui-rule-scope c-state#/rule/condition/scope #/properties/country',
      ].sort(),
    );
    expect(refs(fixture(), '/state')).toEqual(
      ['conditional-required #/then/required/0 state', 'control-scope c-state#/scope #/properties/state'].sort(),
    );
    expect(refs(fixture(), '/discount')).toEqual(
      [
        'dependent #/dependentRequired/discount discount',
        'rule-ref #/x-rules/0/assert/compare/0/ref 0/discount',
        'rule-path #/x-rules/0/path 0/discount',
        'control-scope c-discount#/scope #/properties/discount',
      ].sort(),
    );
  });

  it('includes references to descendants and flags the ones living inside the location', () => {
    const found = findReferences(fixture(), '/items');
    const external = found.filter((r) => !r.internal).map((r) => `${r.kind} ${r.text}`);
    expect(external.sort()).toEqual(['computed-selector /items/*/total', 'computed-selector /items/*', 'computed-ref 0/qty'].sort());
    expect(found.some((r) => r.internal && r.kind === 'control-scope' && r.text === '#/properties/qty')).toBe(true);
  });

  it('works on documents that do not compile and reports where-selector matches from the plan', () => {
    const doc = createDocument({
      schema: {
        type: 'object',
        properties: {
          a: { type: 'number', 'x-score': 1 },
          b: { type: 'number', 'x-score': 2 },
          broken: { type: 'number', 'x-computed': { add: [{ ref: '/a' }, { nope: 1 }] } },
          score: { type: 'number', 'x-computed': { sum: { where: { 'x-score': 1 } } } },
        },
      },
      uiSchema: { type: 'VerticalLayout', elements: [] },
    });
    expect(errorsOf(doc).length).toBeGreaterThan(0);
    const found = findReferences(doc, '/a');
    expect(found.map((r) => r.kind).sort()).toEqual(['computed-ref', 'selector-match']);
    expect(found.find((r) => r.kind === 'selector-match')!.at).toBe('#/properties/score/x-computed');
    expect(findReferences(doc, '/b')).toEqual([]);
  });
});

describe('renameField', () => {
  it('rewrites relative refs, required, both scope forms and UI rule refs, keeping property order', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/customer/first', newKey: 'given' });
    expect(res.diagnostics).toEqual([]);
    const s = res.doc.schema.properties!['customer'] as Record<string, any>;
    expect(Object.keys(s['properties'])).toEqual(['given', 'last', 'full']);
    expect(s['properties'].full['x-computed']).toEqual({ concat: [{ ref: '1/given' }, ' ', { ref: '/customer/last' }] });
    expect(s['required']).toEqual(['given']);
    const ui = serializeDocument(res.doc);
    expect(ui).toContain('"#/properties/customer/properties/given"');
    expect(ui).toContain('"ref": "/customer/given"');
    expect(errorsOf(res.doc)).toEqual([]);
  });

  it('renames a parent: absolute refs and data-pointer scopes inside change, relative refs stay', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/customer', newKey: 'client' });
    const s = res.doc.schema.properties!['client'] as Record<string, any>;
    expect(Object.keys(res.doc.schema.properties!)[0]).toBe('client');
    expect(s['properties'].full['x-computed']).toEqual({ concat: [{ ref: '1/first' }, ' ', { ref: '/client/last' }] });
    const text = serializeDocument(res.doc);
    expect(text).toContain('"scope": "/client/last"');
    expect(text).toContain('"scope": "#/properties/client/properties/first"');
    expect(text).toContain('"ref": "/client/first"');
    expect(bindings(res.doc)).not.toContain('customer');
    expect(errorsOf(res.doc)).toEqual([]);
  });

  it('renames an array item field: relative refs, selector filters, detail scopes and detail rules', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/items/*/qty', newKey: 'quantity' });
    const item = (res.doc.schema.properties!['items'] as Record<string, any>)['items'];
    expect(Object.keys(item.properties)).toEqual(['quantity', 'price', 'total']);
    expect(item.properties.total['x-computed']).toEqual({ mul: [{ ref: '1/quantity' }, { ref: '1/price' }] });
    expect(item.required).toEqual(['quantity']);
    expect((res.doc.schema.properties!['bigCount'] as Record<string, any>)['x-computed'].count.filter).toEqual({
      compare: [{ ref: '0/quantity' }, '>', 10],
    });
    const text = serializeDocument(res.doc);
    expect(text).toContain('"scope": "#/properties/quantity"');
    expect(text).toContain('"ref": "0/quantity"');
    expect(bindings(res.doc)).not.toContain('qty');
    expect(errorsOf(res.doc)).toEqual([]);
  });

  it('renames an array: selector paths change, item-relative refs and detail scopes stay', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/items', newKey: 'lines' });
    const props = res.doc.schema.properties as Record<string, any>;
    expect(props['subtotal']['x-computed']).toEqual({ sum: { path: '/lines/*/total' } });
    expect(props['bigCount']['x-computed'].count.path).toBe('/lines/*');
    expect(props['bigCount']['x-computed'].count.filter.compare[0]).toEqual({ ref: '0/qty' });
    expect(props['lines'].items.properties.total['x-computed']).toEqual({ mul: [{ ref: '1/qty' }, { ref: '1/price' }] });
    const text = serializeDocument(res.doc);
    expect(text).toContain('"scope": "#/properties/lines"');
    expect(text).toContain('"scope": "#/properties/qty"');
    expect(errorsOf(res.doc)).toEqual([]);
  });

  it('renames required, dependentRequired values, if conditions, rule refs and rule scopes', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/country', newKey: 'nation' });
    const s = res.doc.schema as Record<string, any>;
    expect(s['required']).toEqual(['nation']);
    expect(s['dependentRequired']).toEqual({ discount: ['nation'] });
    expect(s['if']).toEqual({ properties: { nation: { const: 'US' } }, required: ['nation'] });
    expect(s['x-rules'][0].when).toEqual({ ref: '/nation' });
    expect(bindings(res.doc)).not.toContain('country');
    expect(errorsOf(res.doc)).toEqual([]);
  });

  it('renames dependentRequired keys and rule paths', () => {
    const res = apply(fixture(), { type: 'renameField', pointer: '/discount', newKey: 'rebate' });
    const s = res.doc.schema as Record<string, any>;
    expect(s['dependentRequired']).toEqual({ rebate: ['country'] });
    expect(s['x-rules'][0].path).toBe('0/rebate');
    expect(s['x-rules'][0].assert.compare[0]).toEqual({ ref: '0/rebate' });
    expect(Object.keys(s['properties']).slice(-1)).toEqual(['rebate']);
  });

  it('refuses an existing key, the root and unknown fields', () => {
    const doc = fixture();
    for (const cmd of [
      { type: 'renameField', pointer: '/country', newKey: 'state' },
      { type: 'renameField', pointer: '', newKey: 'x' },
      { type: 'renameField', pointer: '/nope', newKey: 'x' },
      { type: 'renameField', pointer: '/country', newKey: '__proto__' },
    ] as Command[]) {
      const res = applyCommand(doc, cmd);
      expect(res.changed).toBe(false);
      expect(res.doc).toBe(doc);
      expect(res.diagnostics[0].severity).toBe('error');
    }
  });
});

describe('removeField', () => {
  it('refuse mode lists the references and leaves the document unchanged', () => {
    const doc = fixture();
    const res = applyCommand(doc, { type: 'removeField', pointer: '/customer/first', mode: 'refuse' });
    expect(res.doc).toBe(doc);
    expect(res.changed).toBe(false);
    const [error, ...infos] = res.diagnostics;
    expect(error.severity).toBe('error');
    expect(error.message).toContain('2 references');
    expect(infos.map((d) => d.at).sort()).toEqual([
      '#/properties/customer/properties/full/x-computed/concat/0/ref',
      'c-discount#/rules/0/condition/expr/ref',
    ]);
  });

  it('refuse mode removes an unreferenced field with its control and required entry', () => {
    let doc = fixture();
    doc = applyCommand(doc, {
      type: 'addField',
      parent: '',
      key: 'notes',
      schema: { type: 'string' },
      required: true,
      ui: { container: 'root' },
    }).doc;
    const res = apply(doc, { type: 'removeField', pointer: '/notes' });
    expect(res.diagnostics).toEqual([]);
    expect(serializeDocument(res.doc)).toBe(serializeDocument(fixture()));
  });

  it('cascade removes the field, its controls and requirement entries and reports dangling expressions', () => {
    const res = apply(fixture(), { type: 'removeField', pointer: '/country', mode: 'cascade' });
    expect(res.changed).toBe(true);
    const s = res.doc.schema as Record<string, any>;
    expect(s['properties'].country).toBeUndefined();
    expect(s['required']).toBeUndefined();
    expect(s['dependentRequired']).toEqual({ discount: [] });
    expect(s['if']).toEqual({ properties: { country: { const: 'US' } }, required: ['country'] });
    expect(serializeDocument(res.doc)).not.toContain('c-country');
    expect(res.diagnostics.every((d) => d.severity === 'warning')).toBe(true);
    expect(res.diagnostics.map((d) => d.at).sort()).toEqual(
      ['#/if/properties/country', '#/if/required/0', '#/x-rules/0/when/ref', 'c-state#/rule/condition/scope'].sort(),
    );
  });

  it('cascade on an array item field removes the detail control and reports item expressions', () => {
    const res = apply(fixture(), { type: 'removeField', pointer: '/items/*/qty', mode: 'cascade' });
    const item = (res.doc.schema.properties!['items'] as Record<string, any>)['items'];
    expect(Object.keys(item.properties)).toEqual(['price', 'total']);
    expect(item.required).toBeUndefined();
    expect(serializeDocument(res.doc)).not.toContain('c-qty');
    expect(res.diagnostics.map((d) => d.at).sort()).toEqual(
      [
        '#/properties/bigCount/x-computed/count/filter/compare/0/ref',
        '#/properties/items/items/properties/total/x-computed/mul/0/ref',
        'c-price#/rule/condition/expr/compare/0/ref',
      ].sort(),
    );
  });

  it('cascade on an array removes its control (with the detail) and reports selector paths', () => {
    const res = apply(fixture(), { type: 'removeField', pointer: '/items', mode: 'cascade' });
    const text = serializeDocument(res.doc);
    expect(text).not.toContain('c-items');
    expect(text).not.toContain('d-items');
    expect(res.diagnostics.map((d) => d.at).sort()).toEqual(
      [
        '#/properties/bigCount/x-computed/count/filter/compare/0/ref',
        '#/properties/bigCount/x-computed/count/path',
        '#/properties/subtotal/x-computed/sum/path',
      ].sort(),
    );
  });

  it('cascade removes dependentRequired keys and secondary definitions', () => {
    const doc = createDocument({
      schema: {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' } },
        dependentRequired: { a: ['b'] },
        allOf: [{ properties: { a: { minLength: 1 } }, required: ['a'] }],
      },
    });
    const res = apply(doc, { type: 'removeField', pointer: '/a', mode: 'cascade' });
    expect(res.doc.schema).toEqual({ type: 'object', properties: { b: { type: 'string' } }, allOf: [{ properties: {} }] });
    expect(res.diagnostics).toEqual([]);
  });
});

describe('x-checks references', () => {
  it('finds and renames references inside async check entries', () => {
    const b = createBuilder(
      {
        schema: {
          type: 'object',
          properties: { email: { type: 'string' } },
          'x-checks': [
            { id: 'free', use: 'emailAvailable', args: [{ ref: '/email' }], message: 'Taken', path: '0/email', when: { ref: '/email' } },
          ],
        },
      },
      { pluginChecks: ['emailAvailable'] },
    );
    expect(b.dependentsOf('/email').map((r) => r.kind)).toEqual(expect.arrayContaining(['rule-ref', 'rule-path']));
    expect(b.execute({ type: 'renameField', pointer: '/email', newKey: 'mail' }).ok).toBe(true);
    expect(JSON.stringify(b.doc.schema)).toContain('"/mail"');
    expect(JSON.stringify(b.doc.schema)).toContain('"0/mail"');
  });
});
