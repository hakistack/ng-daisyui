import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  compileForm,
  createFormSessionSync,
  createWalk,
  diffContracts,
  migrateData,
  validateManifest,
  type FormManifest,
} from '../src/index.js';

const load = (name: string) => JSON.parse(readFileSync(new URL(`./${name}.manifest.json`, import.meta.url), 'utf8')) as FormManifest;
const open = (m: FormManifest, data?: unknown) => createFormSessionSync({ schema: m.schema, uiSchema: m.uiSchema }, { data });

describe('example contracts', () => {
  it.each(['contact', 'onboarding', 'inspection.v1', 'inspection.v2'])('%s is a valid contract', (name) => {
    const { diagnostics } = validateManifest(load(name));
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('contact: conditional requirement and hidden-value exclusion come from the contract', () => {
    const s = open(load('contact'), {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      topic: 'sales',
      message: 'Hello there, team!',
      consent: true,
    });
    expect(s.validate().valid).toBe(true);
    expect(s.field('/phone').visible).toBe(false);
    s.setValue('/preferredContact', 'phone');
    expect(s.field('/phone')).toMatchObject({ visible: true, required: true });
    expect(s.validate().issues.map((i) => i.pointer)).toEqual(['/phone']);
    s.setValue('/phone', '+52 55 1234 5678');
    s.setValue('/preferredContact', 'email');
    expect(s.output()).not.toHaveProperty('phone');
  });

  it('onboarding: computed values, conditional branches, cross-field rules and a 4-step walk', () => {
    const s = open(load('onboarding'), {
      person: { firstName: 'Grace', lastName: 'Hopper', email: 'grace@navy.mil', birthDate: '1906-12-09' },
      employment: { contract: 'full', startDate: '1900-01-01', monthlySalary: 1000 },
      dependents: [
        { name: 'A', relationship: 'child' },
        { name: 'B', relationship: 'spouse', covered: false },
      ],
      plan: 'plus',
    });
    expect(s.get('/person/fullName')).toBe('Grace Hopper');
    expect(s.get('/employment/annualSalary')).toBe(14000);
    expect(s.get('/coveredDependents')).toBe(1);
    expect(s.get('/monthlyCost')).toBe(65);
    expect(s.validate().issues).toEqual([expect.objectContaining({ ruleId: 'start-after-birth', pointer: '/employment/startDate' })]);
    s.setValue('/employment/contract', 'contractor');
    expect(s.field('/employment/agency').required).toBe(true);
    expect(s.get('/employment/annualSalary')).toBe(12000);
    expect(
      createWalk(s)
        .steps()
        .map((x) => x.label),
    ).toEqual(['Personal', 'Employment', 'Family', 'Benefits', 'Review']);
  });

  it('inspection: hundreds of fields, annotation selectors, scoring and verdict without engine knowledge', () => {
    const m = load('inspection.v1');
    const plan = compileForm({ schema: m.schema, uiSchema: m.uiSchema });
    expect(plan.nodes.length).toBeGreaterThan(400);
    const s = createFormSessionSync(plan, { data: { property: 'Elm St 12', inspector: 'J. Doe', date: '2026-11-18' } });
    expect(s.get('/result')).toBe('PASS');
    s.patch({
      '/areas/unit/kitchen/condition': 'deficient',
      '/areas/unit/kitchen/damaged': true,
      '/areas/outside/roof/condition': 'deficient',
      '/areas/outside/roof/missing': true,
    });
    expect(s.get('/counts/moderate')).toBe(1);
    expect(s.get('/counts/severe')).toBe(1);
    expect(s.get('/areas/unit/deficiencyCount')).toBe(1);
    expect(s.get('/score')).toBe(89);
    s.insertItem('/findings', { location: 'Unit 4B', severity: 'life-threatening' });
    expect(s.get('/result')).toBe('FAIL — life-threatening deficiency');
    s.setValue('/areas/unit/kitchen/condition', 'ok');
    expect(s.get('/areas/unit/kitchen/damaged')).toBeUndefined();
    expect(s.get('/counts/moderate')).toBe(0);
  });

  it('inspection v1 → v2: semantic diff and data migration with a report', () => {
    const v1 = load('inspection.v1');
    const v2 = load('inspection.v2');
    const diff = diffContracts(v1, v2);
    expect(diff.breaking).toBe(true);
    expect(diff.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'renamed', pointer: '/observations' }),
        expect.objectContaining({ kind: 'constraint-changed', pointer: '/observations/*/notes', breaking: true }),
        expect.objectContaining({ kind: 'added', pointer: '/areas/unit/carbon-monoxide-alarm' }),
      ]),
    );
    const data = {
      property: 'Elm St 12',
      inspector: 'J. Doe',
      date: '2026-11-18',
      findings: [{ location: 'Lobby', severity: 'low', notes: 'x'.repeat(800) }],
    };
    const { data: migrated, report } = migrateData(data, v2.migratesFrom!.operations, { to: { schema: v2.schema, uiSchema: v2.uiSchema } });
    expect(migrated).toMatchObject({ observations: [{ location: 'Lobby' }] });
    expect(migrated).not.toHaveProperty('findings');
    expect(report.renamed).toEqual([{ from: '/findings', to: '/observations' }]);
    expect(report.validation.map((i) => [i.pointer, i.keyword])).toEqual([['/observations/0/notes', 'maxLength']]);
    expect(open(v2, migrated).get('/counts/low')).toBe(1);
  });
});
