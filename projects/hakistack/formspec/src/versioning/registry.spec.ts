import { describe, expect, it } from 'vitest';

import type { FormManifest } from '../contracts.js';
import { verifyContract } from './manifest.js';
import { createMemoryRegistry } from './registry.js';

const manifest = (version: string, extra: Partial<FormManifest> = {}): FormManifest => ({
  formspec: '1',
  id: 'acme.survey',
  version,
  schema: { type: 'object', properties: { score: { type: 'integer', minimum: 0 } } },
  ...extra,
});

describe('memory contract registry', () => {
  it('saves drafts, publishes with integrity and lists versions by semver', async () => {
    const reg = createMemoryRegistry();
    for (const v of ['1.10.0', '1.2.0', '1.9.0-rc.1', '2.0.0-beta']) await reg.saveDraft(manifest(v));
    const draft = await reg.saveDraft(manifest('1.2.0', { title: 'Updated draft' }));
    expect(draft.status).toBe('draft');
    expect(Object.isFrozen(draft)).toBe(true);

    const published = await reg.publish('acme.survey', '1.2.0');
    expect(published).toMatchObject({ status: 'published', title: 'Updated draft' });
    expect(await verifyContract(published)).toBe(true);
    await reg.publish('acme.survey', '1.10.0');

    expect((await reg.list('acme.survey')).map((l) => [l.version, l.status])).toEqual([
      ['1.2.0', 'published'],
      ['1.9.0-rc.1', 'draft'],
      ['1.10.0', 'published'],
      ['2.0.0-beta', 'draft'],
    ]);
    expect((await reg.latest('acme.survey'))?.version).toBe('1.10.0');
    expect((await reg.latest('acme.survey', { includeDrafts: true }))?.version).toBe('2.0.0-beta');
    expect(await reg.get('acme.survey', '9.9.9')).toBeUndefined();
    expect(await reg.latest('other.form')).toBeUndefined();
  });

  it('published versions are immutable', async () => {
    const reg = createMemoryRegistry();
    await reg.saveDraft(manifest('1.0.0'));
    await reg.publish('acme.survey', '1.0.0');
    await expect(reg.saveDraft(manifest('1.0.0', { title: 'sneaky' }))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    await expect(reg.publish('acme.survey', '1.0.0')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    const stored = await reg.get('acme.survey', '1.0.0');
    expect(stored?.title).toBeUndefined();
    expect(() => {
      (stored as { title?: string }).title = 'mutated';
    }).toThrow(TypeError);
  });

  it('deprecation re-seals and drops the version from latest', async () => {
    const reg = createMemoryRegistry();
    await reg.saveDraft(manifest('1.0.0'));
    await reg.saveDraft(manifest('1.1.0'));
    await expect(reg.deprecate('acme.survey', '1.1.0')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    await reg.publish('acme.survey', '1.0.0');
    await reg.publish('acme.survey', '1.1.0');
    const dep = await reg.deprecate('acme.survey', '1.1.0');
    expect(dep.status).toBe('deprecated');
    expect(await verifyContract(dep)).toBe(true);
    expect(await reg.deprecate('acme.survey', '1.1.0')).toEqual(dep);
    expect((await reg.latest('acme.survey'))?.version).toBe('1.0.0');
    await expect(reg.saveDraft(manifest('1.1.0'))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });

  it('verifies integrity on read and detects tampered storage', async () => {
    const storage = new Map<string, string>();
    const reg = createMemoryRegistry({ storage });
    await reg.saveDraft(manifest('1.0.0'));
    await reg.publish('acme.survey', '1.0.0');
    const key = 'acme.survey@1.0.0';
    storage.set(key, storage.get(key)!.replace('"minimum":0', '"minimum":-100'));
    await expect(reg.get('acme.survey', '1.0.0')).rejects.toMatchObject({
      code: 'INVALID_MANIFEST',
      message: expect.stringMatching(/Integrity/),
    });
    await expect(reg.list('acme.survey')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    storage.set(key, '{not json');
    await expect(reg.get('acme.survey', '1.0.0')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });

  it('rejects invalid manifests and malformed keys', async () => {
    const reg = createMemoryRegistry();
    await expect(
      reg.saveDraft({ ...manifest('1.0.0'), schema: { type: 'object', properties: { a: { pattern: '(a+)+$' } } } }),
    ).rejects.toMatchObject({
      code: 'INVALID_MANIFEST',
    });
    await expect(reg.get('acme.survey', 'latest')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    await expect(reg.get('../etc', '1.0.0')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    await expect(reg.publish('acme.survey', '1.0.0')).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });

  it('strips a stale integrity when saving a draft', async () => {
    const reg = createMemoryRegistry();
    const draft = await reg.saveDraft(
      manifest('1.0.0', { status: 'published', integrity: { algorithm: 'sha-256', digest: 'a'.repeat(64) } }),
    );
    expect(draft.status).toBe('draft');
    expect(draft.integrity).toBeUndefined();
  });
});
