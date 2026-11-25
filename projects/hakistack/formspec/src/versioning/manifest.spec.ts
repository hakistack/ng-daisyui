import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { FormManifest } from '../contracts.js';
import { canonicalStringify } from '../json.js';
import { contractDigest, publishContract, validateManifest, verifyContract } from './manifest.js';
import { compareSemver, isSemver } from './semver.js';

const base: FormManifest = {
  formspec: '1',
  id: 'acme.onboarding',
  version: '1.2.0',
  title: 'Onboarding',
  schema: {
    type: 'object',
    properties: { name: { type: 'string', minLength: 1 }, age: { type: 'integer' } },
    required: ['name'],
  },
  operations: { submit: 'createOnboarding' },
};

const codes = (input: unknown) => validateManifest(input).diagnostics.map((d) => `${d.code}@${d.at}`);

describe('validateManifest', () => {
  it('accepts a valid manifest and returns a frozen copy', () => {
    const res = validateManifest(base);
    expect(res.diagnostics).toEqual([]);
    expect(res.manifest).toEqual(base);
    expect(res.manifest).not.toBe(base);
    expect(Object.isFrozen(res.manifest)).toBe(true);
    expect(Object.isFrozen(res.manifest!.schema)).toBe(true);
  });

  it('reports envelope problems as INVALID_MANIFEST', () => {
    expect(codes(null)).toEqual(['INVALID_MANIFEST@#']);
    const bad = {
      formspec: '2',
      id: 'Acme Onboarding',
      version: '1.2',
      status: 'live',
      plugins: [
        { name: 'geo', version: '^1' },
        { name: 'geo', version: '1', required: true },
      ],
      locales: { 'not a tag': {}, es: { 'name.label': 3 } },
      operations: { 'bad key': 'x', submit: '' },
      integrity: { algorithm: 'md5', digest: 'x' },
    };
    const res = validateManifest(bad);
    expect(res.manifest).toBeUndefined();
    const at = res.diagnostics.filter((d) => d.code === 'INVALID_MANIFEST').map((d) => d.at);
    expect(at).toEqual(
      expect.arrayContaining([
        '#/formspec',
        '#/id',
        '#/version',
        '#/status',
        '#/plugins/0/required',
        '#/plugins/1',
        '#/locales/not a tag',
        '#/locales/es/name.label',
        '#/operations/bad key',
        '#/operations/submit',
        '#/integrity',
        '#/schema',
      ]),
    );
  });

  it('includes compile diagnostics of the schema and UI schema', () => {
    const res = validateManifest({
      ...base,
      schema: { type: 'object', properties: { total: { type: 'number', 'x-computed': { add: [{ ref: '/missing' }, 1] } } } },
      uiSchema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/nope' }] },
    });
    expect(res.manifest).toBeUndefined();
    expect(res.diagnostics.map((d) => d.code)).toEqual(expect.arrayContaining(['UNKNOWN_PATH']));
  });

  it('checks migratesFrom: lower version and well-formed operations, refusing forbidden segments', () => {
    const res = validateManifest({
      ...base,
      migratesFrom: {
        version: '2.0.0',
        operations: [
          { op: 'rename', from: '/a', to: '/__proto__/polluted' },
          { op: 'convert', path: '/age', to: 'decimal' },
          { op: 'move', from: '/a', to: '/a/b' },
          { op: 'explode' },
        ],
      },
    });
    expect(res.diagnostics.map((d) => `${d.code}@${d.at}`)).toEqual([
      'INVALID_MANIFEST@#/migratesFrom/version',
      'FORBIDDEN_PATH@#/migratesFrom/operations/0/to',
      'INVALID_MANIFEST@#/migratesFrom/operations/1/to',
      'INVALID_MANIFEST@#/migratesFrom/operations/2',
      'INVALID_MANIFEST@#/migratesFrom/operations/3',
    ]);
  });

  it('warns about unknown members without failing', () => {
    const res = validateManifest({ ...base, owner: 'me' });
    expect(res.manifest).toBeDefined();
    expect(res.diagnostics).toEqual([expect.objectContaining({ code: 'INVALID_MANIFEST', severity: 'warning', at: '#/owner' })]);
  });

  it('drops __proto__ members of untrusted input', () => {
    const input = JSON.parse('{"formspec":"1","id":"x","version":"1.0.0","schema":true,"__proto__":{"polluted":1}}');
    const res = validateManifest(input);
    expect(res.manifest).toBeDefined();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.keys(res.manifest!)).not.toContain('__proto__');
  });
});

describe('contract integrity', () => {
  it('digest is SHA-256 of the canonical serialization without integrity', async () => {
    const expected = createHash('sha256').update(canonicalStringify(base)).digest('hex');
    expect(await contractDigest(base)).toBe(expected);
    expect(await contractDigest({ ...base, integrity: { algorithm: 'sha-256', digest: '0'.repeat(64) } })).toBe(expected);
    // Key order does not matter.
    const reordered = JSON.parse(JSON.stringify({ version: base.version, schema: base.schema, ...base })) as FormManifest;
    expect(await contractDigest(reordered)).toBe(expected);
  });

  it('publishContract seals a deep-frozen published copy that verifies', async () => {
    const published = await publishContract(base);
    expect(published.status).toBe('published');
    expect(published.integrity?.algorithm).toBe('sha-256');
    expect(published.integrity?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.isFrozen((published.schema as { properties: object }).properties)).toBe(true);
    expect(base.status).toBeUndefined();
    expect(await verifyContract(published)).toBe(true);
  });

  it('detects tampering', async () => {
    const published = await publishContract(base);
    const tampered = JSON.parse(JSON.stringify(published)) as FormManifest;
    (tampered.schema as { properties: { name: { minLength: number } } }).properties.name.minLength = 0;
    expect(await verifyContract(tampered)).toBe(false);
    expect(await verifyContract({ ...published, integrity: undefined })).toBe(false);
    expect(await verifyContract(null as unknown as FormManifest)).toBe(false);
  });

  it('refuses invalid or deprecated manifests', async () => {
    await expect(publishContract({ ...base, id: 'BAD' })).rejects.toMatchObject({ name: 'FormspecError', code: 'INVALID_MANIFEST' });
    await expect(publishContract({ ...base, status: 'deprecated' })).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });
});

describe('semver', () => {
  it('orders by precedence', () => {
    const sorted = [
      '1.0.0',
      '1.0.0-alpha.1',
      '1.0.0-alpha',
      '0.9.10',
      '1.0.0-beta',
      '1.0.0-alpha.beta',
      '0.9.2',
      '1.0.0-rc.1',
      '1.0.0-beta.11',
      '1.0.0-beta.2',
    ].sort(compareSemver);
    expect(sorted).toEqual([
      '0.9.2',
      '0.9.10',
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ]);
    expect(compareSemver('1.0.0+build.1', '1.0.0')).toBe(0);
    expect(isSemver('01.0.0')).toBe(false);
    expect(isSemver('1.0')).toBe(false);
    expect(() => compareSemver('x', '1.0.0')).toThrow();
  });
});
