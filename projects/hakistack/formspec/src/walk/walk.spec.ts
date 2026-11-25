import { describe, expect, it } from 'vitest';

import type { UiSchema } from '../contracts.js';
import { createFormSessionSync } from '../engine/create.js';
import { REVIEW_STEP, createWalk } from './walk.js';

const schema = {
  type: 'object',
  required: ['name', 'company'],
  properties: {
    name: { type: 'string' },
    hasCompany: { type: 'boolean' },
    company: { type: 'string' },
    plan: {
      type: 'string',
      oneOf: [
        { const: 'p', title: 'Pro' },
        { const: 'f', title: 'Free' },
      ],
    },
    vat: { type: 'string' },
  },
};

const ui: UiSchema = {
  type: 'Categorization',
  elements: [
    {
      type: 'Category',
      label: 'You',
      elements: [
        { type: 'Control', scope: '#/properties/name' },
        { type: 'Control', scope: '#/properties/hasCompany' },
      ],
    },
    {
      type: 'Category',
      label: 'Company',
      options: { priority: 3 },
      rule: { effect: 'SHOW', condition: { expr: { ref: '/hasCompany' } } },
      elements: [
        { type: 'Control', scope: '#/properties/company' },
        { type: 'Control', scope: '#/properties/vat' },
      ],
    },
    {
      type: 'Category',
      label: 'Plan',
      options: { priority: 1 },
      elements: [{ type: 'Control', scope: '#/properties/plan', label: 'Plan' }],
    },
  ],
};

describe('FormWalk', () => {
  it('skips steps hidden by rules (conditional steps) and blocks invalid steps in guided mode', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui });
    const walk = createWalk(s);
    expect(walk.steps().map((x) => x.label)).toEqual(['You', 'Plan', 'Review']);
    expect(walk.next()).toEqual({ ok: false, issueCount: 1 });
    expect(walk.current.status).toBe('invalid');
    expect(s.isTouched('/name')).toBe(true);
    s.patch({ '/name': 'Ada', '/hasCompany': true });
    expect(walk.steps().map((x) => x.label)).toEqual(['You', 'Company', 'Plan', 'Review']);
    expect(walk.next().ok).toBe(true);
    expect(walk.current.label).toBe('Company');
    expect(walk.canGoTo(REVIEW_STEP)).toBe(false);
  });

  it('shares state with the form view: no copies', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui });
    const walk = createWalk(s, { navigation: 'free' });
    walk.goTo(walk.steps()[1].id);
    s.setValue('/plan', 'p');
    expect(walk.summary().find((x) => x.step.label === 'Plan')!.items).toEqual([
      { pointer: '/plan', label: 'Plan', value: 'p', display: 'Pro' },
    ]);
    expect(s.get('/plan')).toBe('p');
  });

  it('orders by priority, tracks progress and resumes', () => {
    const s = createFormSessionSync({ schema, uiSchema: ui }, { data: { name: 'Ada', hasCompany: true, company: 'Acme' } });
    const walk = createWalk(s, { order: 'priority', navigation: 'free' });
    expect(walk.steps().map((x) => x.label)).toEqual(['Plan', 'Company', 'You', 'Review']);
    walk.goTo(walk.steps()[2].id);
    const state = walk.state();
    const again = createWalk(s, { order: 'priority', navigation: 'free' });
    again.restore(JSON.parse(JSON.stringify(state)));
    expect(again.current.label).toBe('You');
    expect(again.progress()).toEqual({ completed: 3, total: 3, percent: 100 });
    expect(again.canSubmit).toBe(true);
  });

  it('falls back to top-level elements when there is no Categorization', () => {
    const s = createFormSessionSync({ schema });
    const walk = createWalk(s, { review: false });
    expect(walk.steps()).toHaveLength(5);
    expect(() => createWalk(s, { categorization: 'nope' })).toThrow(/No Categorization/);
  });
});
