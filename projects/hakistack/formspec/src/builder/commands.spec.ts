import { describe, expect, it } from 'vitest';

import { jsonEqual } from '../json.js';
import { compileForm } from '../plan/compile.js';
import { applyCommand, applyCommands, describeCommand, type Command } from './commands.js';
import { createDocument, serializeDocument, type BuilderDocument } from './document.js';
import { findUiElement } from './ui-tree.js';

const base = (): BuilderDocument =>
  createDocument({
    schema: {
      type: 'object',
      title: 'Order',
      properties: {
        name: { type: 'string' },
        email: { type: 'string', format: 'email' },
        age: { type: 'integer' },
        address: { type: 'object', properties: { street: { type: 'string' }, city: { type: 'string' } } },
        lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' }, qty: { type: 'number' } } } },
      },
      required: ['name'],
    },
    uiSchema: {
      type: 'VerticalLayout',
      id: 'root',
      elements: [
        { type: 'Control', id: 'c-name', scope: '#/properties/name' },
        { type: 'Control', id: 'c-email', scope: '#/properties/email', options: { placeholder: 'you@example.com' } },
        { type: 'Control', id: 'c-age', scope: '#/properties/age' },
        {
          type: 'Group',
          id: 'g-address',
          label: 'Address',
          elements: [
            { type: 'Control', id: 'c-street', scope: '#/properties/address/properties/street' },
            { type: 'Control', id: 'c-city', scope: '#/properties/address/properties/city' },
          ],
        },
        {
          type: 'Control',
          id: 'c-lines',
          scope: '#/properties/lines',
          options: {
            detail: { type: 'HorizontalLayout', id: 'd-lines', elements: [{ type: 'Control', id: 'c-sku', scope: '#/properties/sku' }] },
          },
        },
        { type: 'Categorization', id: 'steps', elements: [{ type: 'Category', id: 'step-1', label: 'One', elements: [] }] },
      ],
    },
    manifest: { formspec: '1', id: 'acme.order', version: '1.0.0' },
  });

const errorsOf = (doc: BuilderDocument) =>
  compileForm({ schema: doc.schema, uiSchema: doc.uiSchema }).diagnostics.filter((d) => d.severity === 'error');

function isDeepFrozen(v: unknown): boolean {
  if (v === null || typeof v !== 'object') return true;
  return Object.isFrozen(v) && Object.values(v).every(isDeepFrozen);
}

/** Applies a command, checks it changed the document, that the result is frozen and that the inverse restores it exactly. */
function roundTrip(doc: BuilderDocument, cmd: Command): BuilderDocument {
  const res = applyCommand(doc, cmd);
  expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(res.changed).toBe(true);
  expect(isDeepFrozen(res.doc)).toBe(true);
  expect(isDeepFrozen(doc)).toBe(true);
  // the inverse is plain data
  expect(JSON.parse(JSON.stringify(res.inverse))).toEqual(res.inverse);
  const back = applyCommand(res.doc, JSON.parse(JSON.stringify(res.inverse)) as Command);
  expect(jsonEqual(back.doc, doc)).toBe(true);
  expect(serializeDocument(back.doc)).toBe(serializeDocument(doc));
  return res.doc;
}

const ALL: [string, Command][] = [
  [
    'addField',
    {
      type: 'addField',
      parent: '',
      key: 'phone',
      schema: { type: 'string' },
      index: 1,
      required: true,
      ui: { container: 'root', index: 2 },
    },
  ],
  [
    'addField (array item)',
    { type: 'addField', parent: '/lines/*', key: 'price', schema: { type: 'number' }, ui: { container: 'd-lines' } },
  ],
  ['removeField', { type: 'removeField', pointer: '/name' }],
  ['removeField cascade', { type: 'removeField', pointer: '/address', mode: 'cascade' }],
  ['renameField', { type: 'renameField', pointer: '/address/city', newKey: 'town' }],
  ['moveField', { type: 'moveField', pointer: '/age', index: 0 }],
  ['setKeyword', { type: 'setKeyword', pointer: '/age', keyword: 'minimum', value: 18 }],
  ['setKeyword remove', { type: 'setKeyword', pointer: '/email', keyword: 'format' }],
  ['setKeyword root', { type: 'setKeyword', pointer: '', keyword: 'title', value: 'Purchase order' }],
  ['setRequired', { type: 'setRequired', pointer: '/email', required: true }],
  ['setRequired off', { type: 'setRequired', pointer: '/name', required: false }],
  ['setComputed', { type: 'setComputed', pointer: '/age', expr: { add: [{ ref: '/lines/0/qty' }, 1] } }],
  ['addUiElement', { type: 'addUiElement', container: 'g-address', index: 0, element: { type: 'Label', text: 'Where we ship' } }],
  ['removeUiElement', { type: 'removeUiElement', id: 'c-email' }],
  ['moveUiElement', { type: 'moveUiElement', id: 'c-age', container: 'g-address', index: 1 }],
  ['setUiProperty', { type: 'setUiProperty', id: 'c-email', path: ['options', 'widget'], value: 'email' }],
  ['setUiProperty remove', { type: 'setUiProperty', id: 'c-email', path: ['options', 'placeholder'] }],
  [
    'setRule',
    { type: 'setRule', id: 'c-age', rules: [{ effect: 'HIDE', condition: { scope: '#/properties/name', schema: { const: '' } } }] },
  ],
  ['wrapInGroup', { type: 'wrapInGroup', ids: ['c-age', 'c-name'], label: 'Basics' }],
  ['addCategory', { type: 'addCategory', categorization: 'steps', label: 'Two' }],
  ['addCategory create', { type: 'addCategory', categorization: { create: { container: 'root', variant: 'stepper' } }, label: 'First' }],
  ['setManifest', { type: 'setManifest', patch: { title: 'Order form', version: '1.1.0' } }],
  ['patch', { type: 'patch', ops: [{ path: ['schema', 'description'], value: 'An order' }, { path: ['schema', 'required'] }] }],
];

describe('applyCommand inverses', () => {
  it.each(ALL)('%s: inverse restores the exact previous document', (_name, cmd) => {
    const doc = roundTrip(base(), cmd);
    expect(errorsOf(doc)).toEqual([]);
  });

  it('every command type is covered', () => {
    const types = new Set(ALL.map(([, c]) => c.type));
    expect([...types].sort()).toEqual(
      [
        'addCategory',
        'addField',
        'addUiElement',
        'moveField',
        'moveUiElement',
        'patch',
        'removeField',
        'removeUiElement',
        'renameField',
        'setComputed',
        'setKeyword',
        'setManifest',
        'setRequired',
        'setRule',
        'setUiProperty',
        'wrapInGroup',
      ].sort(),
    );
    for (const [, c] of ALL) expect(describeCommand(c)).toMatch(/\S/);
  });

  it('applyCommands inverse restores the input of the whole sequence', () => {
    const doc = base();
    const res = applyCommands(
      doc,
      ALL.slice(0, 8)
        .map(([, c]) => c)
        .filter((c) => c.type !== 'removeField'),
    );
    expect(res.changed).toBe(true);
    expect(serializeDocument(applyCommand(res.doc, res.inverse).doc)).toBe(serializeDocument(doc));
  });

  it('a failing command returns the same document, an error and a no-op inverse', () => {
    const doc = base();
    const res = applyCommand(doc, { type: 'addField', parent: '', key: 'name', schema: { type: 'string' } });
    expect(res.doc).toBe(doc);
    expect(res.changed).toBe(false);
    expect(res.inverse).toEqual({ type: 'patch', ops: [] });
    expect(res.diagnostics[0]).toMatchObject({ severity: 'error', at: '/name' });
  });

  it('a command that changes nothing reports no change', () => {
    const doc = base();
    for (const cmd of [
      { type: 'setKeyword', pointer: '/age', keyword: 'type', value: 'integer' },
      { type: 'setRequired', pointer: '/name', required: true },
      { type: 'moveUiElement', id: 'c-name', container: 'root', index: 0 },
      { type: 'renameField', pointer: '/name', newKey: 'name' },
    ] as Command[]) {
      const res = applyCommand(doc, cmd);
      expect(res.changed).toBe(false);
      expect(res.diagnostics).toEqual([]);
    }
  });
});

describe('field commands', () => {
  it('addField places the property and computes control scopes relative to the container context', () => {
    let doc = roundTrip(base(), ALL[0][1]);
    expect(Object.keys(doc.schema.properties!)).toEqual(['name', 'phone', 'email', 'age', 'address', 'lines']);
    expect(doc.schema.required).toEqual(['name', 'phone']);
    const ui = doc.uiSchema as unknown as { elements: { type: string; id: string; scope?: string }[] };
    expect(ui.elements[2]).toEqual({ id: 'el-1', type: 'Control', scope: '#/properties/phone' });

    doc = roundTrip(base(), ALL[1][1]);
    const detail = findUiElement(doc.uiSchema, 'd-lines')!.element as { elements: { scope: string }[] };
    expect(detail.elements.map((e) => e.scope)).toEqual(['#/properties/sku', '#/properties/price']);

    doc = roundTrip(base(), {
      type: 'addField',
      parent: '/address',
      key: 'zip',
      schema: { type: 'string' },
      ui: { container: 'g-address', element: { type: 'Control', label: 'ZIP', options: { placeholder: '00000' } } },
    });
    expect(findUiElement(doc.uiSchema, 'el-1')!.element).toEqual({
      id: 'el-1',
      type: 'Control',
      scope: '#/properties/address/properties/zip',
      label: 'ZIP',
      options: { placeholder: '00000' },
    });
  });

  it('addField refuses array-item controls outside the detail, duplicates, bad keys and non-object parents', () => {
    const doc = base();
    for (const cmd of [
      { type: 'addField', parent: '/lines/*', key: 'x', schema: { type: 'string' }, ui: { container: 'root' } },
      { type: 'addField', parent: '', key: 'email', schema: { type: 'string' } },
      { type: 'addField', parent: '', key: '__proto__', schema: { type: 'string' } },
      { type: 'addField', parent: '', key: '*', schema: { type: 'string' } },
      { type: 'addField', parent: '/age', key: 'x', schema: { type: 'string' } },
      { type: 'addField', parent: '/nope', key: 'x', schema: { type: 'string' } },
      { type: 'addField', parent: '', key: 'x', schema: { type: 'string', default: (() => 1) as unknown as number } },
      { type: 'addField', parent: '', key: 'x', schema: { type: 'string' }, ui: { container: 'steps' } },
      { type: 'addField', parent: '', key: 'x', schema: { type: 'string' }, ui: { container: 'c-name' } },
    ] as Command[]) {
      const res = applyCommand(doc, cmd);
      expect(res.doc, JSON.stringify(cmd)).toBe(doc);
      expect(res.diagnostics[0].severity).toBe('error');
    }
  });

  it('moveField reorders properties; setRequired toggles required entries', () => {
    let doc = roundTrip(base(), { type: 'moveField', pointer: '/address/city', index: 0 });
    expect(Object.keys((doc.schema.properties!['address'] as { properties: object }).properties)).toEqual(['city', 'street']);
    doc = roundTrip(base(), { type: 'setRequired', pointer: '/address/city', required: true });
    expect((doc.schema.properties!['address'] as { required: string[] }).required).toEqual(['city']);
    doc = roundTrip(base(), { type: 'setRequired', pointer: '/name', required: false });
    expect(doc.schema.required).toBeUndefined();
  });

  it('setKeyword and setComputed validate their input', () => {
    const doc = base();
    for (const cmd of [
      { type: 'setKeyword', pointer: '/age', keyword: 'properties', value: {} },
      { type: 'setKeyword', pointer: '/age', keyword: 'minimum', value: Number.NaN },
      { type: 'setKeyword', pointer: '/age', keyword: '__proto__', value: 1 },
      { type: 'setKeyword', pointer: '/nope', keyword: 'minimum', value: 1 },
      { type: 'setComputed', pointer: '/age', expr: { nope: [] } },
      { type: 'setComputed', pointer: '/age', expr: { 'x:geo': [] } },
    ] as Command[]) {
      const res = applyCommand(doc, cmd);
      expect(res.doc, JSON.stringify(cmd)).toBe(doc);
      expect(res.diagnostics[0].severity).toBe('error');
    }
    const plugin = applyCommand(doc, { type: 'setComputed', pointer: '/age', expr: { 'x:geo': [] } }, { pluginOps: ['geo'] });
    expect(plugin.changed).toBe(true);
    const cleared = roundTrip(plugin.doc, { type: 'setComputed', pointer: '/age' });
    expect(serializeDocument(cleared)).toBe(serializeDocument(doc));
  });
});

describe('UI commands', () => {
  it('generated ids follow the highest el-<n> and explicit duplicate ids are refused', () => {
    let doc = roundTrip(base(), {
      type: 'addUiElement',
      container: 'root',
      element: { type: 'Group', label: 'A', elements: [{ type: 'Label', text: 'x' }] },
    });
    expect(findUiElement(doc.uiSchema, 'el-1')!.type).toBe('Group');
    expect(findUiElement(doc.uiSchema, 'el-2')!.type).toBe('Label');
    doc = roundTrip(doc, { type: 'addUiElement', container: 'root', element: { type: 'Label', text: 'y' } });
    expect(findUiElement(doc.uiSchema, 'el-3')!.type).toBe('Label');
    const dup = applyCommand(doc, { type: 'addUiElement', container: 'root', element: { type: 'Label', id: 'c-name', text: 'z' } });
    expect(dup.diagnostics[0].severity).toBe('error');
  });

  it('enforces categorization placement, root protection and detail contexts', () => {
    const doc = base();
    for (const cmd of [
      { type: 'addUiElement', container: 'steps', element: { type: 'Label', text: 'x' } },
      { type: 'addUiElement', container: 'root', element: { type: 'Category', label: 'x', elements: [] } },
      { type: 'removeUiElement', id: 'root' },
      { type: 'moveUiElement', id: 'g-address', container: 'g-address', index: 0 },
      { type: 'moveUiElement', id: 'c-name', container: 'd-lines', index: 0 },
      { type: 'moveUiElement', id: 'c-sku', container: 'root', index: 0 },
      { type: 'wrapInGroup', ids: ['c-name', 'c-street'] },
      { type: 'wrapInGroup', ids: ['step-1'] },
      { type: 'setUiProperty', id: 'c-name', path: ['elements'], value: [] },
      { type: 'setUiProperty', id: 'c-name', path: ['type'], value: 'Group' },
      { type: 'setUiProperty', id: 'c-name', path: ['id'], value: 'c-email' },
      { type: 'setRule', id: 'c-name', rules: [{ effect: 'BLINK', condition: { expr: true } }] as never },
      { type: 'setRule', id: 'c-name', rules: [{ effect: 'SHOW', condition: { expr: { nope: 1 } } }] },
    ] as Command[]) {
      const res = applyCommand(doc, cmd);
      expect(res.doc, JSON.stringify(cmd)).toBe(doc);
      expect(res.diagnostics[0].severity, JSON.stringify(cmd)).toBe('error');
    }
    // A label (no data binding) may move into a detail.
    const label = applyCommand(doc, { type: 'addUiElement', container: 'root', element: { type: 'Label', id: 'note', text: 'n' } }).doc;
    roundTrip(label, { type: 'moveUiElement', id: 'note', container: 'd-lines', index: 0 });
  });

  it('setUiProperty prunes emptied objects; setRule writes rule or rules', () => {
    let doc = roundTrip(base(), { type: 'setUiProperty', id: 'c-email', path: ['options', 'placeholder'] });
    expect(findUiElement(doc.uiSchema, 'c-email')!.element).toEqual({ type: 'Control', id: 'c-email', scope: '#/properties/email' });
    doc = roundTrip(base(), { type: 'setUiProperty', id: 'g-address', path: ['type'], value: 'HorizontalLayout' });
    expect(findUiElement(doc.uiSchema, 'g-address')!.type).toBe('HorizontalLayout');
    const show = { effect: 'SHOW' as const, condition: { expr: { ref: '/name' } } };
    doc = roundTrip(base(), { type: 'setRule', id: 'c-age', rules: [show] });
    expect(findUiElement(doc.uiSchema, 'c-age')!.element['rule']).toEqual(show);
    doc = roundTrip(doc, { type: 'setRule', id: 'c-age', rules: [show, { effect: 'DISABLE', condition: { expr: false } }] });
    expect(findUiElement(doc.uiSchema, 'c-age')!.element['rule']).toBeUndefined();
    expect((findUiElement(doc.uiSchema, 'c-age')!.element['rules'] as unknown[]).length).toBe(2);
    doc = roundTrip(doc, { type: 'setRule', id: 'c-age', rules: [] });
    expect(findUiElement(doc.uiSchema, 'c-age')!.element).toEqual({ type: 'Control', id: 'c-age', scope: '#/properties/age' });
  });

  it('setUiProperty can replace an array detail (ids assigned) and rename an id', () => {
    let doc = roundTrip(base(), {
      type: 'setUiProperty',
      id: 'c-lines',
      path: ['options', 'detail'],
      value: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/qty' }] },
    });
    expect(findUiElement(doc.uiSchema, 'el-1')!.context).toEqual(['lines', '*']);
    expect(findUiElement(doc.uiSchema, 'el-2')!.target).toEqual(['lines', '*', 'qty']);
    doc = roundTrip(doc, { type: 'setUiProperty', id: 'el-2', path: ['id'], value: 'c-qty' });
    expect(findUiElement(doc.uiSchema, 'c-qty')).toBeDefined();
  });

  it('wrapInGroup keeps document order and position; addCategory creates or extends categorizations', () => {
    let doc = roundTrip(base(), { type: 'wrapInGroup', ids: ['c-age', 'c-email'], label: 'More', id: 'g-more' });
    const root = doc.uiSchema as unknown as { elements: { id: string; elements?: { id: string }[] }[] };
    expect(root.elements.map((e) => e.id)).toEqual(['c-name', 'g-more', 'g-address', 'c-lines', 'steps']);
    expect(root.elements[1].elements!.map((e) => e.id)).toEqual(['c-email', 'c-age']);

    doc = roundTrip(base(), { type: 'addCategory', categorization: 'steps', label: 'Zero', index: 0, id: 'step-0' });
    expect((findUiElement(doc.uiSchema, 'steps')!.element['elements'] as { id: string }[]).map((e) => e.id)).toEqual(['step-0', 'step-1']);

    doc = roundTrip(base(), {
      type: 'addCategory',
      categorization: { create: { container: 'root', index: 0, id: 'wiz', variant: 'tabs' } },
      label: 'A',
    });
    expect(findUiElement(doc.uiSchema, 'wiz')!.element).toEqual({
      type: 'Categorization',
      id: 'wiz',
      options: { variant: 'tabs' },
      elements: [{ id: 'el-1', type: 'Category', label: 'A', elements: [] }],
    });
    const bad = applyCommand(base(), { type: 'addCategory', categorization: 'g-address', label: 'x' });
    expect(bad.diagnostics[0].severity).toBe('error');
  });
});

describe('document commands', () => {
  it('setManifest merges, removes and validates members', () => {
    let doc = roundTrip(base(), { type: 'setManifest', patch: { status: 'draft', version: undefined } });
    expect(doc.manifest).toEqual({ formspec: '1', id: 'acme.order', status: 'draft' });
    doc = roundTrip(doc, { type: 'setManifest', patch: { formspec: undefined, id: undefined, status: undefined } });
    expect(doc.manifest).toBeUndefined();
    for (const patch of [{ schema: {} }, { formspec: '2' }, { status: 'gone' }, { id: 3 }]) {
      expect(applyCommand(base(), { type: 'setManifest', patch } as Command).diagnostics[0].severity).toBe('error');
    }
  });

  it('patch validates paths and the resulting document shape', () => {
    const doc = base();
    for (const ops of [
      [{ path: ['__proto__'], value: 1 }],
      [{ path: ['uiSchema'], value: { elements: [] } }],
      [{ path: ['extra'], value: 1 }],
      [{ path: ['schema', 'nope', 'x'] }],
    ]) {
      const res = applyCommand(doc, { type: 'patch', ops } as Command);
      expect(res.doc).toBe(doc);
      expect(res.diagnostics[0].severity).toBe('error');
    }
  });
});
