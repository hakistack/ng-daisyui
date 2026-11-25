import { describe, expect, it } from 'vitest';

import type { UiSchema } from '../contracts.js';
import { createFormSessionSync } from '../engine/create.js';
import { renderTree, type ArrayRender, type ControlRender, type LayoutRender, type RenderNode } from './tree.js';
import { createWidgetRegistry } from './widgets.js';

const schema = {
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', title: 'Name', maxLength: 40 },
    bio: { type: 'string' },
    age: { type: 'integer', minimum: 0 },
    email: { type: 'string', format: 'email' },
    plan: { type: 'string', enum: ['free', 'pro'] },
    tier: {
      oneOf: [
        { const: 1, title: 'Bronze' },
        { const: 2, title: 'Gold' },
      ],
    },
    tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] }, uniqueItems: true },
    active: { type: 'boolean' },
    total: { type: 'number', 'x-computed': { add: [1, 2] } },
    items: { type: 'array', maxItems: 2, items: { type: 'object', properties: { label: { type: 'string' } } } },
  },
};

function find(node: RenderNode, pred: (n: RenderNode) => boolean): RenderNode | undefined {
  if (pred(node)) return node;
  const kids =
    node.kind === 'layout' || node.kind === 'category'
      ? node.children
      : node.kind === 'categorization'
        ? node.categories
        : node.kind === 'array'
          ? node.items.map((i) => i.content)
          : [];
  for (const k of kids) {
    const hit = find(k, pred);
    if (hit) return hit;
  }
  return undefined;
}

const control = (root: RenderNode, pointer: string) =>
  find(root, (n) => (n.kind === 'control' || n.kind === 'array') && n.pointer === pointer) as ControlRender | ArrayRender;

describe('renderTree', () => {
  it('resolves widgets by type, format, options and computed state', () => {
    const ui: UiSchema = {
      type: 'VerticalLayout',
      elements: [
        ...['name', 'age', 'email', 'plan', 'tier', 'tags', 'active', 'total', 'items'].map((k) => ({
          type: 'Control' as const,
          scope: `#/properties/${k}`,
        })),
        { type: 'Control', scope: '#/properties/bio', options: { widget: 'textarea' } },
      ],
    };
    const { root, diagnostics } = renderTree(createFormSessionSync({ schema, uiSchema: ui }));
    const widgets = Object.fromEntries(
      ['/name', '/bio', '/age', '/email', '/plan', '/tier', '/tags', '/active', '/total', '/items'].map((p) => [
        p,
        control(root, p).widget,
      ]),
    );
    expect(widgets).toEqual({
      '/name': 'text',
      '/bio': 'textarea',
      '/age': 'integer',
      '/email': 'email',
      '/plan': 'select',
      '/tier': 'select',
      '/tags': 'multiselect',
      '/active': 'checkbox',
      '/total': 'output',
      '/items': 'array',
    });
    expect(diagnostics).toEqual([]);
    expect(control(root, '/tier').choices).toEqual([
      { value: 1, label: 'Bronze' },
      { value: 2, label: 'Gold' },
    ]);
    expect(control(root, '/name')).toMatchObject({ label: 'Name', required: true, maxLength: 40 });
    expect(control(root, '/total')).toMatchObject({ computed: true, readOnly: true, value: 3 });
  });

  it('reports unknown widgets and falls back safely', () => {
    const ui: UiSchema = {
      type: 'VerticalLayout',
      elements: [{ type: 'Control', scope: '#/properties/name', options: { widget: 'signature-pad' } }],
    };
    const { root, diagnostics } = renderTree(createFormSessionSync({ schema, uiSchema: ui }));
    expect(control(root, '/name').widget).toBe('text');
    expect(diagnostics[0]).toMatchObject({ code: 'UNKNOWN_WIDGET', severity: 'warning' });
    const registry = createWidgetRegistry().register({ id: 'signature-pad', test: { widget: 'signature-pad', rank: 10 } });
    expect(control(renderTree(createFormSessionSync({ schema, uiSchema: ui }), { widgets: registry }).root, '/name').widget).toBe(
      'signature-pad',
    );
  });

  it('renders array items through their detail layout with add/remove capabilities', () => {
    const s = createFormSessionSync({ schema }, { data: { name: 'x', items: [{ label: 'a' }, { label: 'b' }] } });
    const items = control(renderTree(s).root, '/items') as ArrayRender;
    expect(items.items.map((i) => i.pointer)).toEqual(['/items/0', '/items/1']);
    expect(control(items.items[1].content, '/items/1/label').value).toBe('b');
    expect(items).toMatchObject({ canAdd: false, canRemove: true });
  });

  it('omits hidden elements unless asked, and carries issues for touched-agnostic display', () => {
    const ui: UiSchema = {
      type: 'VerticalLayout',
      elements: [
        { type: 'Control', scope: '#/properties/active' },
        {
          type: 'Group',
          label: 'More',
          rule: { effect: 'SHOW', condition: { expr: { ref: '/active' } } },
          elements: [{ type: 'Control', scope: '#/properties/name' }],
        },
      ],
    };
    const s = createFormSessionSync({ schema, uiSchema: ui });
    expect(find(renderTree(s).root, (n) => n.kind === 'layout' && n.type === 'Group')).toBeUndefined();
    const hidden = find(renderTree(s, { includeHidden: true }).root, (n) => n.kind === 'layout' && n.type === 'Group') as LayoutRender;
    expect(hidden.visible).toBe(false);
    s.setValue('/active', true);
    const name = control(renderTree(s).root, '/name');
    expect(name.issues.map((i) => i.keyword)).toEqual(['required']);
  });

  it('renders unresolved controls as safe placeholders', () => {
    const s = createFormSessionSync({ schema });
    const tree = renderTree(s).root;
    expect(find(tree, (n) => n.kind === 'invalid')).toBeUndefined();
  });
});
