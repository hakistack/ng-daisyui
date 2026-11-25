import { describe, expect, it } from 'vitest';

import { compileForm } from '../plan/compile.js';
import { applyCommand, type Command } from './commands.js';
import { createDocument, type BuilderDocument } from './document.js';
import { DEFAULT_PALETTE, paletteItem } from './palette.js';
import { findUiElement } from './ui-tree.js';

const errorsOf = (doc: BuilderDocument) =>
  compileForm({ schema: doc.schema, uiSchema: doc.uiSchema }).diagnostics.filter((d) => d.severity === 'error');

function run(doc: BuilderDocument, cmd: Command): BuilderDocument {
  const res = applyCommand(doc, cmd);
  expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return res.doc;
}

describe('DEFAULT_PALETTE', () => {
  it('has unique ids, the expected items and returns plain JSON', () => {
    const ids = DEFAULT_PALETTE.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'text',
      'textarea',
      'number',
      'integer',
      'email',
      'date',
      'boolean',
      'toggle',
      'select',
      'radio',
      'multiselect',
      'object',
      'array',
      'group',
      'categorization',
      'category',
    ]) {
      expect(ids).toContain(id);
    }
    for (const item of DEFAULT_PALETTE) {
      const created = item.create('myField');
      expect(JSON.parse(JSON.stringify(created))).toEqual(created);
      expect(['field', 'layout', 'advanced']).toContain(item.category);
    }
    expect(paletteItem('email')!.create('mail').schema).toEqual({ type: 'string', format: 'email', title: 'Mail' });
    expect(paletteItem('toggle')!.create('on').ui).toEqual({ type: 'Control', scope: '#/properties/on', options: { widget: 'toggle' } });
  });

  it.each(DEFAULT_PALETTE.filter((p) => p.create('k').schema !== undefined).map((p) => [p.id]))(
    '%s compiles without errors when added to a form',
    (id) => {
      const item = paletteItem(id)!;
      const { schema, ui } = item.create('field');
      const doc = run(createDocument(), {
        type: 'addField',
        parent: '',
        key: 'field',
        schema: schema!,
        ui: { container: 'el-1', element: ui },
      });
      expect(errorsOf(doc)).toEqual([]);
    },
  );

  it('array items receive fields in their detail layout, objects in their group', () => {
    let doc = createDocument();
    const arr = paletteItem('array')!.create('lines');
    doc = run(doc, { type: 'addField', parent: '', key: 'lines', schema: arr.schema!, ui: { container: 'el-1', element: arr.ui } });
    const qty = paletteItem('number')!.create('qty');
    doc = run(doc, { type: 'addField', parent: '/lines/*', key: 'qty', schema: qty.schema!, ui: { container: 'el-3', element: qty.ui } });
    expect(findUiElement(doc.uiSchema, 'el-4')!.target).toEqual(['lines', '*', 'qty']);

    const obj = paletteItem('object')!.create('address');
    doc = run(doc, { type: 'addField', parent: '', key: 'address', schema: obj.schema!, ui: { container: 'el-1', element: obj.ui } });
    const street = paletteItem('text')!.create('street');
    doc = run(doc, {
      type: 'addField',
      parent: '/address',
      key: 'street',
      schema: street.schema!,
      ui: { container: 'el-5', element: street.ui },
    });
    expect(findUiElement(doc.uiSchema, 'el-6')!.element['scope']).toBe('#/properties/address/properties/street');
    expect(errorsOf(doc)).toEqual([]);
  });

  it('layout items insert into a form and compile', () => {
    let doc = createDocument();
    for (const id of ['group', 'row', 'label', 'categorization']) {
      doc = run(doc, { type: 'addUiElement', container: 'el-1', element: paletteItem(id)!.create('Section').ui });
    }
    const steps = (doc.uiSchema as unknown as { elements: { type: string; id: string }[] }).elements.find(
      (e) => e.type === 'Categorization',
    )!;
    doc = run(doc, { type: 'addUiElement', container: steps.id, element: paletteItem('category')!.create('Step 2').ui });
    expect(errorsOf(doc)).toEqual([]);
    expect(applyCommand(doc, { type: 'addUiElement', container: 'el-1', element: paletteItem('category')!.create('x').ui }).changed).toBe(
      false,
    );
  });
});
