import { describe, expect, it } from 'vitest';

import type { FormManifest } from '../contracts.js';
import { compileForm } from '../plan/compile.js';
import { cfworkerValidator } from '../validation/cfworker.js';
import { fromOpenApi, pascalCaseId, toOpenApi } from './openapi.js';

const manifest: FormManifest = {
  formspec: '1',
  id: 'acme.order-form',
  version: '1.0.0',
  title: 'Order',
  schema: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $defs: {
      money: { type: 'number', minimum: 0, multipleOf: 0.01 },
      line: {
        type: 'object',
        properties: {
          sku: { type: 'string', minLength: 1 },
          price: { $ref: '#/$defs/money' },
          children: { type: 'array', items: { $ref: '#/$defs/line' } },
        },
        required: ['sku'],
      },
    },
    type: 'object',
    properties: {
      lines: { type: 'array', items: { $ref: '#/$defs/line' }, minItems: 1 },
      total: { $ref: '#/$defs/money', 'x-computed': { sum: { path: '/lines/*/price' } } },
      sameAsLines: { $ref: '#/properties/lines' },
      meta: { const: { $ref: '#/not-a-ref' } },
    },
    required: ['lines'],
  },
  operations: { submit: 'createOrder', draft: 'saveOrderDraft' },
};

/** Loose view for asserting on nested JSON. */
type Tree = { readonly [key: string]: Tree };
const tree = (value: unknown) => value as Tree;

const validate = (schema: unknown, data: unknown) =>
  cfworkerValidator.compile({ schema: schema as never, resources: {}, formats: { mode: 'annotation' } }).validate(data).length === 0;

const samples: unknown[] = [
  { lines: [{ sku: 'a', price: 1.5 }] },
  { lines: [{ sku: 'a', price: 1.5, children: [{ sku: 'b', price: 2 }] }], total: 3.5 },
  { lines: [] },
  { lines: [{ sku: '', price: 1 }] },
  { lines: [{ sku: 'a', price: -1 }] },
  { lines: [{ sku: 'a', children: [{ price: 1 }] }] },
  { lines: [{ sku: 'a' }], sameAsLines: [{ sku: 'x' }] },
  { lines: [{ sku: 'a' }], sameAsLines: [{}] },
  { lines: [{ sku: 'a' }], meta: { $ref: '#/not-a-ref' } },
  { lines: [{ sku: 'a' }], meta: 1 },
  {},
];

describe('toOpenApi', () => {
  it('produces an OpenAPI 3.1 document with hoisted $defs and one POST per operation', () => {
    const doc = tree(toOpenApi(manifest, { serverUrl: 'https://api.example.com' }));
    expect(doc['openapi']).toBe('3.1.0');
    expect(doc['jsonSchemaDialect']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(doc['info']).toMatchObject({ title: 'Order', version: '1.0.0', 'x-formspec': { id: 'acme.order-form', version: '1.0.0' } });
    expect(doc['servers']).toEqual([{ url: 'https://api.example.com' }]);
    const schemas = doc['components'].schemas;
    expect(Object.keys(schemas)).toEqual(['AcmeOrderForm', 'money', 'line', 'FormspecValidationErrors']);
    const main = schemas.AcmeOrderForm;
    expect(main.$defs).toBeUndefined();
    expect(main.$schema).toBeUndefined();
    expect(main.properties.lines.items.$ref).toBe('#/components/schemas/line');
    expect(main.properties.total['x-computed']).toEqual({ sum: { path: '/lines/*/price' } });
    expect(main.properties.sameAsLines.$ref).toBe('#/components/schemas/AcmeOrderForm/properties/lines');
    // data in const is not rewritten
    expect(main.properties.meta.const).toEqual({ $ref: '#/not-a-ref' });
    expect(schemas.line.properties.price.$ref).toBe('#/components/schemas/money');
    expect(schemas.line.properties.children.items.$ref).toBe('#/components/schemas/line');

    const submit = doc['paths']['/forms/acme.order-form/submit'].post;
    expect(submit.operationId).toBe('createOrder');
    expect(submit.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/AcmeOrderForm' });
    expect(Object.keys(submit.responses)).toEqual(['200', '422']);
    expect(doc['paths']['/forms/acme.order-form/draft'].post.operationId).toBe('saveOrderDraft');
    expect(Object.isFrozen(doc)).toBe(true);
  });

  it('avoids component name collisions', () => {
    const doc = tree(
      toOpenApi({
        ...manifest,
        id: 'line',
        schema: { $defs: { Line: { type: 'string' }, 'a b': { type: 'number' } }, $ref: '#/$defs/a b' },
      }),
    );
    const schemas = doc['components'].schemas;
    expect(Object.keys(schemas)).toEqual(['Line', 'Line_2', 'a_b', 'FormspecValidationErrors']);
    expect(schemas.Line.$ref).toBe('#/components/schemas/a_b');
  });

  it('pascal-cases ids', () => {
    expect(pascalCaseId('acme.onboarding')).toBe('AcmeOnboarding');
    expect(pascalCaseId('3d-model')).toBe('Form3dModel');
  });
});

describe('fromOpenApi', () => {
  it('round-trips: the extracted schema compiles and validates the same data', () => {
    const doc = toOpenApi(manifest);
    const { schema, diagnostics } = fromOpenApi(doc, { operationId: 'createOrder' });
    expect(diagnostics).toEqual([]);
    const s = tree(schema);
    expect(s.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(Object.keys(s.$defs).sort()).toEqual(['line', 'money']);
    expect(s.properties.sameAsLines.$ref).toBe('#/properties/lines');
    expect(compileForm({ schema }).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const sample of samples) expect(validate(schema, sample)).toBe(validate(manifest.schema, sample));
    // sanity: the samples exercise both outcomes
    expect(samples.map((x) => validate(manifest.schema, x))).toContain(true);
    expect(samples.map((x) => validate(manifest.schema, x))).toContain(false);
  });

  it('never fetches remote references', () => {
    const doc = {
      openapi: '3.1.0',
      paths: {
        '/x': {
          post: {
            operationId: 'op',
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: { a: { $ref: 'https://evil.example/schema.json' }, b: { $ref: '#/components/schemas/B' } },
                  },
                },
              },
            },
          },
        },
      },
      components: { schemas: { B: { $ref: 'other.yaml#/C' } } },
    };
    const { schema, diagnostics } = fromOpenApi(doc, { operationId: 'op' });
    expect(diagnostics.map((d) => d.code)).toEqual(['REMOTE_REF_BLOCKED', 'REMOTE_REF_BLOCKED']);
    expect(tree(schema).$defs.B).toEqual({ $ref: 'other.yaml#/C' });
  });

  it('resolves requestBody references and reports unknown operations and missing components', () => {
    const doc = {
      openapi: '3.1.0',
      paths: { '/x': { put: { operationId: 'op', requestBody: { $ref: '#/components/requestBodies/Body' } } } },
      components: {
        requestBodies: { Body: { content: { 'application/vnd.acme+json': { schema: { $ref: '#/components/schemas/Missing' } } } } },
        schemas: {},
      },
    };
    expect(fromOpenApi(doc, { operationId: 'nope' }).diagnostics.map((d) => d.code)).toEqual(['UNKNOWN_OPERATION']);
    const res = fromOpenApi(doc, { operationId: 'op' });
    expect(res.diagnostics.map((d) => d.code)).toEqual(['UNRESOLVED_REF']);
    expect(
      fromOpenApi({ openapi: '3.1.0', paths: { '/x': { post: { operationId: 'op' } } } }, { operationId: 'op' }).diagnostics[0].code,
    ).toBe('INVALID_SCHEMA');
    expect(fromOpenApi('nope', { operationId: 'op' }).diagnostics[0].code).toBe('INVALID_SCHEMA');
  });

  it('warns on OpenAPI 3.0 and rejects other dialects', () => {
    const body = { requestBody: { content: { 'application/json': { schema: { type: 'string' } } } } };
    const v30 = fromOpenApi({ openapi: '3.0.3', paths: { '/x': { post: { operationId: 'op', ...body } } } }, { operationId: 'op' });
    expect(v30.diagnostics.map((d) => [d.code, d.severity])).toEqual([['UNSUPPORTED_FEATURE', 'warning']]);
    const other = fromOpenApi(
      {
        openapi: '3.1.0',
        jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base',
        paths: { '/x': { post: { operationId: 'op', ...body } } },
      },
      { operationId: 'op' },
    );
    expect(other.diagnostics.map((d) => [d.code, d.severity])).toEqual([['UNSUPPORTED_FEATURE', 'error']]);
  });
});
