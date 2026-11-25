import { describe, expect, it } from 'vitest';

import { createBuilder, type BuilderEvent } from './builder.js';
import { createDocument, serializeDocument } from './document.js';

const add = (key: string, container = 'el-1') =>
  ({ type: 'addField', parent: '', key, schema: { type: 'string' }, ui: { container } }) as const;

describe('createBuilder', () => {
  it('executes commands, undoes and redoes them exactly', () => {
    const b = createBuilder();
    const initial = b.serialize();
    expect(b.canUndo).toBe(false);
    expect(b.execute(add('name')).ok).toBe(true);
    const afterName = b.serialize();
    b.execute(add('email'));
    expect(b.history).toEqual({ past: ['Add field name', 'Add field email'], future: [] });
    expect(b.undo()).toBe(true);
    expect(b.serialize()).toBe(afterName);
    expect(b.undo()).toBe(true);
    expect(b.serialize()).toBe(initial);
    expect(b.undo()).toBe(false);
    expect(b.history).toEqual({ past: [], future: ['Add field name', 'Add field email'] });
    expect(b.redo()).toBe(true);
    expect(b.serialize()).toBe(afterName);
    b.redo();
    expect(Object.keys(b.doc.schema.properties!)).toEqual(['name', 'email']);
    expect(b.redo()).toBe(false);
  });

  it('a new command clears redo; failed commands change nothing and leave history alone', () => {
    const b = createBuilder();
    b.execute(add('a'));
    b.undo();
    const before = b.doc;
    const res = b.execute(add('a', 'missing'));
    expect(res.ok).toBe(false);
    expect(res.diagnostics[0].severity).toBe('error');
    expect(b.doc).toBe(before);
    expect(b.canRedo).toBe(true);
    b.execute(add('b'));
    expect(b.canRedo).toBe(false);
  });

  it('runs a command array as one all-or-nothing transaction and one undo step', () => {
    const b = createBuilder();
    const initial = b.doc;
    const failed = b.execute([add('a'), add('b'), add('a')]);
    expect(failed.ok).toBe(false);
    expect(b.doc).toBe(initial);
    expect(b.canUndo).toBe(false);

    const ok = b.execute(
      [
        add('a'),
        { type: 'setRequired', pointer: '/a', required: true },
        { type: 'setKeyword', pointer: '/a', keyword: 'minLength', value: 2 },
      ],
      'Add required field',
    );
    expect(ok.ok).toBe(true);
    expect(b.history.past).toEqual(['Add required field']);
    expect(b.doc.schema).toEqual({ type: 'object', properties: { a: { type: 'string', minLength: 2 } }, required: ['a'] });
    b.undo();
    expect(serializeDocument(b.doc)).toBe(serializeDocument(initial));
  });

  it('notifies subscribers and stops after unsubscribe; no-ops do not notify', () => {
    const b = createBuilder();
    const events: BuilderEvent[] = [];
    const off = b.subscribe((e) => events.push(e));
    b.execute(add('a'));
    b.execute({ type: 'setKeyword', pointer: '/a', keyword: 'type', value: 'string' });
    b.undo();
    b.redo();
    expect(events.map((e) => `${e.type}:${e.label}`)).toEqual(['execute:Add field a', 'undo:Add field a', 'redo:Add field a']);
    expect(events[2].doc).toBe(b.doc);
    off();
    b.execute(add('b'));
    expect(events.length).toBe(3);
  });

  it('caches the plan per document and exposes compile diagnostics', () => {
    const b = createBuilder();
    b.execute(add('a'));
    const plan = b.plan;
    expect(b.plan).toBe(plan);
    expect(b.diagnostics).toEqual([]);
    b.execute({ type: 'setComputed', pointer: '/a', expr: { ref: '/missing' } });
    expect(b.plan).not.toBe(plan);
    expect(b.diagnostics.map((d) => d.code)).toContain('UNKNOWN_PATH');
  });

  it('replace() imports a document as an undoable step and clears redo', () => {
    const b = createBuilder();
    b.execute(add('a'));
    b.undo();
    const before = b.serialize();
    const next = createDocument({ schema: { type: 'object', properties: { x: { type: 'number' } } } });
    expect(b.replace(next).ok).toBe(true);
    expect(b.canRedo).toBe(false);
    expect(b.doc.schema).toEqual(next.schema);
    b.undo();
    expect(b.serialize()).toBe(before);
    expect(b.replace({ schema: 3 }).ok).toBe(false);
  });

  it('importText() keeps the current document when the text has errors', () => {
    const b = createBuilder();
    const before = b.doc;
    const bad = b.importText('{"schema": {"type": "object", "properties": {"a": {"x-computed": {"ref": "/nope"}}}}}');
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics.some((d) => d.code === 'UNKNOWN_PATH')).toBe(true);
    expect(b.doc).toBe(before);
    expect(b.importText('not json').ok).toBe(false);
    const good = b.importText('{"schema": {"type": "object", "properties": {"a": {"type": "string"}}}}');
    expect(good.ok).toBe(true);
    expect(b.history.past).toEqual(['Import document']);
    expect(b.doc.uiSchema).toMatchObject({ type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/a' }] });
  });

  it('dependentsOf lists references; history is bounded', () => {
    const b = createBuilder(undefined, { historyLimit: 2 });
    b.execute(add('a'));
    b.execute({ type: 'addField', parent: '', key: 'b', schema: { type: 'string', 'x-computed': { ref: '/a' } } });
    b.execute(add('c'));
    expect(b.history.past.length).toBe(2);
    expect(
      b
        .dependentsOf('/a')
        .map((r) => r.kind)
        .sort(),
    ).toEqual(['computed-ref', 'control-scope']);
  });

  it('rejects an invalid initial document and passes plugin operations through', () => {
    expect(() => createBuilder({ schema: 'nope' })).toThrow();
    const b = createBuilder(undefined, { pluginOps: ['geo'] });
    expect(b.execute({ type: 'addField', parent: '', key: 'd', schema: { 'x-computed': { 'x:geo': [] } } }).ok).toBe(true);
    expect(b.execute({ type: 'setComputed', pointer: '/d', expr: { 'x:other': [] } }).ok).toBe(false);
    expect(b.diagnostics).toEqual([]);
  });
});
