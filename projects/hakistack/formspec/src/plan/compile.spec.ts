import { describe, expect, it } from 'vitest';

import { compileForm } from './compile.js';

const codes = (plan: ReturnType<typeof compileForm>) => plan.diagnostics.map((d) => d.code);

describe('compileForm', () => {
  it('builds template nodes with wildcards for array items and additional properties', () => {
    const plan = compileForm({
      schema: {
        type: 'object',
        properties: {
          items: { type: 'array', items: { type: 'object', properties: { qty: { type: 'number' } } } },
          tags: { type: 'object', additionalProperties: { type: 'string' } },
          pair: { type: 'array', prefixItems: [{ type: 'string' }, { type: 'number' }] },
        },
      },
    });
    expect(codes(plan)).toEqual([]);
    expect([...plan.byPointer.keys()]).toEqual([
      '',
      '/items',
      '/items/*',
      '/items/*/qty',
      '/tags',
      '/tags/*',
      '/pair',
      '/pair/0',
      '/pair/1',
    ]);
    expect(plan.nodes[plan.byPointer.get('/items/*/qty')!].wildcards).toBe(1);
  });

  it('merges $ref targets and allOf members, collects conditional branches as conditional nodes', () => {
    const plan = compileForm({
      schema: {
        $defs: { name: { type: 'string', title: 'Name', minLength: 1 } },
        type: 'object',
        properties: { name: { $ref: '#/$defs/name', description: 'Your name' }, country: { type: 'string' } },
        required: ['name'],
        allOf: [{ properties: { email: { type: 'string', format: 'email' } } }],
        if: { properties: { country: { const: 'US' } }, required: ['country'] },
        then: { properties: { state: { type: 'string' } }, required: ['state'] },
      },
    });
    const name = plan.nodes[plan.byPointer.get('/name')!];
    expect(name.title).toBe('Name');
    expect(name.description).toBe('Your name');
    expect(name.requiredStatic).toBe(true);
    expect(plan.nodes[plan.byPointer.get('/email')!].conditional).toBe(false);
    expect(plan.nodes[plan.byPointer.get('/state')!].conditional).toBe(true);
    expect(plan.nodes[0].conditionalRequired).toEqual([{ kind: 'if', ifPath: '#/if', thenRequired: ['state'], elseRequired: [] }]);
  });

  it('resolves $anchor and embedded $id resources', () => {
    const plan = compileForm({
      schema: {
        $id: 'https://example.com/root.json',
        type: 'object',
        properties: { a: { $ref: '#money' }, b: { $ref: 'https://example.com/other.json#/$defs/x' } },
        $defs: {
          money: { $anchor: 'money', type: 'number', minimum: 0 },
          other: { $id: 'other.json', $defs: { x: { type: 'boolean' } } },
        },
      },
    });
    expect(codes(plan)).toEqual([]);
    expect(plan.nodes[plan.byPointer.get('/a')!].types).toEqual(['number']);
    expect(plan.nodes[plan.byPointer.get('/b')!].types).toEqual(['boolean']);
  });

  it('blocks remote references unless registered, and never fetches', () => {
    const blocked = compileForm({ schema: { properties: { a: { $ref: 'https://evil.example/schema.json' } } } });
    expect(codes(blocked)).toContain('REMOTE_REF_BLOCKED');
    const allowed = compileForm({
      schema: { properties: { a: { $ref: 'https://shared.example/money.json' } } },
      resources: { 'https://shared.example/money.json': { type: 'number' } },
    });
    expect(codes(allowed)).toEqual([]);
    expect(allowed.nodes[allowed.byPointer.get('/a')!].types).toEqual(['number']);
  });

  it('cuts recursive schemas and keeps locating data through the recursion', () => {
    const plan = compileForm({
      schema: {
        $defs: {
          node: { type: 'object', properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/$defs/node' } } } },
        },
        $ref: '#/$defs/node',
      },
    });
    expect(codes(plan)).toEqual([]);
    const cut = plan.nodes.find((n) => n.recursiveOf !== undefined);
    expect(cut?.pointer).toBe('/children/*');
  });

  it('orders computed values topologically and detects cycles', () => {
    const ok = compileForm({
      schema: {
        type: 'object',
        properties: {
          c: { type: 'number', 'x-computed': { add: [{ ref: '/b' }, 1] } },
          b: { type: 'number', 'x-computed': { add: [{ ref: '/a' }, 1] } },
          a: { type: 'number' },
        },
      },
    });
    const rankOf = (p: string) => ok.derivations[ok.nodes[ok.byPointer.get(p)!].computed!].rank;
    expect(rankOf('/b')).toBeLessThan(rankOf('/c'));

    const cyclic = compileForm({
      schema: {
        type: 'object',
        properties: {
          x: { type: 'number', 'x-computed': { ref: '/y' } },
          y: { type: 'number', 'x-computed': { ref: '/x' } },
        },
      },
    });
    expect(codes(cyclic).filter((c) => c === 'CIRCULAR_DEPENDENCY')).toHaveLength(2);
  });

  it('reports references to locations the schema does not declare', () => {
    const plan = compileForm({ schema: { type: 'object', properties: { t: { 'x-computed': { ref: '/nope' } } } } });
    expect(codes(plan)).toContain('UNKNOWN_PATH');
    expect(plan.derivations[0].broken).toBe(true);
  });

  it('resolves annotation selectors statically and excludes the selecting location', () => {
    const plan = compileForm({
      schema: {
        type: 'object',
        properties: {
          a: { type: 'boolean', 'x-inspection': { severity: 'major' } },
          b: { type: 'boolean', 'x-inspection': { severity: 'minor' } },
          group: { type: 'object', properties: { c: { type: 'boolean', 'x-inspection': { severity: 'major', area: 'unit' } } } },
          majors: {
            type: 'integer',
            'x-inspection': { severity: 'major' },
            'x-computed': { count: { where: { 'x-inspection': { severity: 'major' } } } },
          },
        },
      },
    });
    expect(codes(plan)).toEqual([]);
    const majors = plan.derivations[plan.nodes[plan.byPointer.get('/majors')!].computed!];
    expect(majors.deps.map((d) => plan.nodes[d.node].pointer).sort()).toEqual(['/a', '/group/c']);
  });

  it('generates a JSON Forms-compatible UI schema when none is given', () => {
    const plan = compileForm({
      schema: {
        type: 'object',
        properties: { name: { type: 'string' }, address: { type: 'object', title: 'Address', properties: { city: { type: 'string' } } } },
      },
    });
    expect(plan.uiGenerated).toBe(true);
    expect(plan.uiSchema).toEqual({
      type: 'VerticalLayout',
      elements: [
        { type: 'Control', scope: '#/properties/name' },
        { type: 'Group', label: 'Address', elements: [{ type: 'Control', scope: '#/properties/address/properties/city' }] },
      ],
    });
  });

  it('validates UI schema scopes and rule shapes', () => {
    const plan = compileForm({
      schema: { type: 'object', properties: { a: { type: 'string' } } },
      uiSchema: {
        type: 'VerticalLayout',
        elements: [
          { type: 'Control', scope: '#/properties/missing' },
          { type: 'Control', scope: '#/properties/a', rule: { effect: 'EXPLODE', condition: { expr: true } } },
          { type: 'Fancy' },
        ],
      },
    });
    expect(codes(plan)).toEqual(expect.arrayContaining(['UNKNOWN_PATH', 'INVALID_UI_SCHEMA']));
  });

  it('rejects other JSON Schema dialects', () => {
    const plan = compileForm({ schema: { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object' } });
    expect(codes(plan)).toContain('UNSUPPORTED_FEATURE');
  });

  it('enforces plan size limits', () => {
    const properties = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, { type: 'string' }]));
    const plan = compileForm({ schema: { type: 'object', properties }, limits: { maxPlanNodes: 10 } });
    expect(codes(plan)).toContain('LIMIT_EXCEEDED');
  });
});

describe('schema shape (metaschema keyword checks)', () => {
  it.each([
    [{ allOf: 2.5 }, '#/allOf'],
    [{ type: 0 }, '#/type'],
    [{ type: ['string', 'string'] }, '#/type'],
    [{ properties: { a: null } }, '#/properties/a'],
    [{ required: 'a' }, '#/required'],
    [{ minLength: -1 }, '#/minLength'],
    [{ multipleOf: 0 }, '#/multipleOf'],
    [{ items: [{ type: 'string' }] }, '#/items'],
  ])('rejects %j at %s instead of letting a validator crash', (schema, at) => {
    const plan = compileForm({ schema });
    expect(plan.diagnostics).toContainEqual(expect.objectContaining({ code: 'INVALID_SCHEMA', at }));
  });
});
