/* eslint-disable @typescript-eslint/no-explicit-any -- assertions navigate untyped JSON documents */
import { describe, expect, it } from 'vitest';

import type { UiElement } from '../contracts.js';
import { FormspecError } from '../diagnostics.js';
import { createDocument, parseDocument, serializeDocument } from './document.js';
import { ensureIds, stripIds } from './ui-tree.js';

describe('createDocument', () => {
  it('defaults to an empty object schema and an empty vertical layout with an id', () => {
    const doc = createDocument();
    expect(doc).toEqual({ schema: { type: 'object', properties: {} }, uiSchema: { id: 'el-1', type: 'VerticalLayout', elements: [] } });
    expect(Object.isFrozen(doc) && Object.isFrozen(doc.schema) && Object.isFrozen(doc.uiSchema)).toBe(true);
  });

  it('generates the UI schema from the data schema when it is missing', () => {
    const doc = createDocument({
      schema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'object', properties: { c: { type: 'number' } } } } },
    });
    expect(doc.uiSchema).toEqual({
      id: 'el-1',
      type: 'VerticalLayout',
      elements: [
        { id: 'el-2', type: 'Control', scope: '#/properties/a' },
        { id: 'el-3', type: 'Group', label: 'B', elements: [{ id: 'el-4', type: 'Control', scope: '#/properties/b/properties/c' }] },
      ],
    });
  });

  it('copies input (no aliasing), drops schema/uiSchema from the manifest and rejects code', () => {
    const schema = { type: 'object', properties: {} };
    const doc = createDocument({ schema, manifest: { formspec: '1', id: 'x', version: '1', schema: {} } });
    expect(doc.schema).not.toBe(schema);
    expect(doc.manifest).toEqual({ formspec: '1', id: 'x', version: '1' });
    expect(() => createDocument({ schema: { type: 'object', default: () => 1 } })).toThrow(FormspecError);
    expect(() => createDocument({ schema: true })).toThrow(FormspecError);
    expect(() => createDocument({ uiSchema: { elements: [] } })).toThrow(FormspecError);
  });
});

describe('ensureIds', () => {
  const ui: UiElement = {
    type: 'VerticalLayout',
    elements: [
      { type: 'Control', id: 'el-7', scope: '#/properties/a' },
      {
        type: 'Control',
        scope: '#/properties/list',
        options: { detail: { type: 'VerticalLayout', elements: [{ type: 'Label', text: 'x' }] } },
      },
      { type: 'Label', id: 'el-7', text: 'duplicate' },
    ],
  };

  it('keeps existing ids, numbers new ones after the highest el-<n> (detail layouts included) and fixes duplicates', () => {
    const out = ensureIds(ui) as unknown as Record<string, any>;
    expect(out['id']).toBe('el-8');
    expect(out['elements'][0].id).toBe('el-7');
    expect(out['elements'][1].id).toBe('el-9');
    expect(out['elements'][1].options.detail.id).toBe('el-10');
    expect(out['elements'][1].options.detail.elements[0].id).toBe('el-11');
    expect(out['elements'][2].id).toBe('el-12');
  });

  it('is stable: a second pass returns the same object, the input is untouched', () => {
    const once = ensureIds(ui);
    expect(ensureIds(once)).toBe(once);
    expect((ui as { id?: string }).id).toBeUndefined();
    expect(ensureIds(ensureIds(ui))).toEqual(once);
  });

  it('stripIds removes ids from elements and details but not from options', () => {
    const stripped = stripIds(ensureIds(ui)) as unknown as Record<string, any>;
    expect(JSON.stringify(stripped)).not.toContain('"id"');
  });
});

describe('serializeDocument / parseDocument', () => {
  const doc = createDocument({
    schema: { type: 'object', properties: { zeta: { type: 'string' }, alpha: { type: 'number' } }, required: ['zeta'] },
    manifest: { formspec: '1', id: 'f', version: '1.0.0' },
  });

  it('is deterministic, keeps authored key order and round-trips', () => {
    const text = serializeDocument(doc);
    expect(text).toBe(serializeDocument(createDocument(JSON.parse(text))));
    expect(text.indexOf('"zeta"')).toBeLessThan(text.indexOf('"alpha"'));
    expect(text.startsWith('{\n  "schema": {')).toBe(true);
    const parsed = parseDocument(text);
    expect(parsed.diagnostics).toEqual([]);
    expect(serializeDocument(parsed.doc!)).toBe(text);
  });

  it('accepts a FormManifest', () => {
    const parsed = parseDocument(JSON.stringify({ formspec: '1', id: 'm', version: '2.0.0', schema: { type: 'object', properties: {} } }));
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.doc!.manifest).toEqual({ formspec: '1', id: 'm', version: '2.0.0' });
  });

  it('reports JSON, shape and compile errors as diagnostics', () => {
    expect(parseDocument('{ nope').diagnostics[0]).toMatchObject({ code: 'INVALID_SCHEMA', severity: 'error' });
    expect(parseDocument('[]').diagnostics[0].message).toContain('JSON object');
    expect(parseDocument('{"uiSchema": {}}').diagnostics[0].message).toContain('"schema"');
    expect(parseDocument('{"schema": 3}').doc).toBeUndefined();
    expect(parseDocument('{"schema": {}, "uiSchema": {"elements": []}}').diagnostics[0].code).toBe('INVALID_UI_SCHEMA');
    expect(parseDocument('{"schema": {}, "manifest": 1}').diagnostics[0].code).toBe('INVALID_MANIFEST');

    const extra = parseDocument('{"schema": {}, "uiSchema": {"type": "VerticalLayout", "elements": []}, "foo": 1}');
    expect(extra.doc).toBeDefined();
    expect(extra.diagnostics).toEqual([expect.objectContaining({ severity: 'warning', at: '/foo' })]);

    const broken = parseDocument(
      JSON.stringify({
        schema: { type: 'object', properties: { a: { type: 'number', 'x-computed': { ref: '/missing' } } } },
        uiSchema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/nope' }] },
      }),
    );
    expect(broken.doc).toBeDefined();
    expect(broken.diagnostics.map((d) => d.code)).toEqual(['UNKNOWN_PATH', 'UNKNOWN_PATH']);
  });
});
