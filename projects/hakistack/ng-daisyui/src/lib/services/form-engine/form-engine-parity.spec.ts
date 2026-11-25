import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ConditionEngine } from '../../components/dynamic-form/condition-engine';
import { ConditionalLogic, FormFieldConfig } from '../../components/dynamic-form/dynamic-form.types';
import { FormEngineService } from './form-engine.service';
import type { FormEngineHandle } from './form-engine.types';

/**
 * Parity between the WASM form engine (`FormEngineService` → `FormHandle` → Rust `form-engine`) and
 * the pure-TS `ConditionEngine` used as the JS fallback by `hk-dynamic-form`.
 *
 * The real engine is loaded: `loadEngineModule()` decodes the inlined base64 WASM, which works under
 * Vitest/jsdom. Every case pins an expected boolean AND asserts both engines agree on it, for each of
 * the four axes (showWhen / hideWhen / requiredWhen / disabledWhen).
 *
 * `ConditionalLogic[]` is an AND-list; there is no OR / nesting in the condition type, so "and"
 * composition is what is covered here.
 */

function field(key: string, partial: Partial<FormFieldConfig> = {}): FormFieldConfig {
  return { id: key, key, type: 'text', label: key, ...partial };
}

/** One target field per axis, all carrying the same AND-list, reading sources `a` and `b`. */
function axisFields(conditions: ConditionalLogic[]): FormFieldConfig[] {
  return [
    field('a'),
    field('b'),
    field('tShow', { showWhen: conditions }),
    field('tHide', { hideWhen: conditions }),
    field('tReq', { requiredWhen: conditions }),
    field('tDis', { disabledWhen: conditions }),
  ];
}

interface AxisResult {
  visibleByShow: boolean;
  visibleByHide: boolean;
  required: boolean;
  disabled: boolean;
}

/** JS reference: the composition `hk-dynamic-form` applies on top of `ConditionEngine` (shouldShowField / isFieldRequired). */
function jsAxes(conditions: ConditionalLogic[], values: Record<string, unknown>): AxisResult {
  const hit = ConditionEngine.evaluateConditions(conditions, values);
  const any = conditions.length > 0;
  return {
    visibleByShow: any ? hit : true,
    visibleByHide: !(any && hit),
    required: any && hit,
    disabled: any && hit,
  };
}

function engineAxes(handle: FormEngineHandle): AxisResult {
  return {
    visibleByShow: handle.isVisible('tShow'),
    visibleByHide: handle.isVisible('tHide'),
    required: handle.isRequired('tReq'),
    disabled: handle.isDisabled('tDis'),
  };
}

function expectedAxes(hit: boolean, any = true): AxisResult {
  return { visibleByShow: any ? hit : true, visibleByHide: !(any && hit), required: any && hit, disabled: any && hit };
}

const eq = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'equals', value });
const neq = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'not-equals', value });
const contains = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'contains', value });
const gt = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'greater-than', value });
const lt = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'less-than', value });
const isIn = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'in', value });
const notIn = (f: string, value: unknown): ConditionalLogic => ({ field: f, operator: 'not-in', value });

type Case = [label: string, values: Record<string, unknown>, conditions: ConditionalLogic[], hit: boolean];

const CASES: Case[] = [
  // equals / not-equals — strict, no coercion
  ['equals: same string', { a: 'x' }, [eq('a', 'x')], true],
  ['equals: different string', { a: 'y' }, [eq('a', 'x')], false],
  ['equals: number vs numeric string is false', { a: 1 }, [eq('a', '1')], false],
  ['equals: same number', { a: 42 }, [eq('a', 42)], true],
  ['equals: boolean true', { a: true }, [eq('a', true)], true],
  ['equals: boolean false vs true', { a: false }, [eq('a', true)], false],
  ['equals: empty string', { a: '' }, [eq('a', '')], true],
  ['equals: null vs null', { a: null }, [eq('a', null)], true],
  ['equals: empty string vs null', { a: '' }, [eq('a', null)], false],
  ['equals: 0 vs false', { a: 0 }, [eq('a', false)], false],
  ['not-equals: different string', { a: 'y' }, [neq('a', 'x')], true],
  ['not-equals: same string', { a: 'x' }, [neq('a', 'x')], false],
  ['not-equals: number vs numeric string', { a: 1 }, [neq('a', '1')], true],
  ['not-equals: string vs null', { a: 'x' }, [neq('a', null)], true],
  ['not-equals: null vs null', { a: null }, [neq('a', null)], false],

  // contains — string-in-string only, case-sensitive
  ['contains: substring', { a: 'hello world' }, [contains('a', 'world')], true],
  ['contains: case-sensitive', { a: 'Hello' }, [contains('a', 'hello')], false],
  ['contains: empty needle', { a: 'abc' }, [contains('a', '')], true],
  ['contains: number field is false', { a: 42 }, [contains('a', '4')], false],
  ['contains: non-string operand is false', { a: '42' }, [contains('a', 4)], false],
  ['contains: array field is false', { a: ['x'] }, [contains('a', 'x')], false],

  // greater-than / less-than — numbers only
  ['greater-than: above', { a: 5 }, [gt('a', 3)], true],
  ['greater-than: equal boundary', { a: 3 }, [gt('a', 3)], false],
  ['greater-than: below', { a: 1 }, [gt('a', 3)], false],
  ['greater-than: negative / fractional', { a: -0.5 }, [gt('a', -1)], true],
  ['greater-than: numeric string field is false', { a: '10' }, [gt('a', 5)], false],
  ['greater-than: numeric string operand is false', { a: 10 }, [gt('a', '5')], false],
  ['greater-than: null field is false', { a: null }, [gt('a', -1)], false],
  ['less-than: below', { a: 2 }, [lt('a', 3)], true],
  ['less-than: equal boundary', { a: 3 }, [lt('a', 3)], false],
  ['less-than: boolean field is false', { a: false }, [lt('a', 1)], false],

  // in / not-in — array operand, strict membership
  ['in: string member', { a: 'admin' }, [isIn('a', ['admin', 'user'])], true],
  ['in: non-member', { a: 'guest' }, [isIn('a', ['admin', 'user'])], false],
  ['in: number member', { a: 2 }, [isIn('a', [1, 2, 3])], true],
  ['in: number vs numeric string member', { a: 2 }, [isIn('a', ['2'])], false],
  ['in: null member', { a: null }, [isIn('a', [null, 'x'])], true],
  ['in: empty array', { a: 'x' }, [isIn('a', [])], false],
  ['in: non-array operand is false', { a: 'admin' }, [isIn('a', 'admin')], false],
  ['not-in: member', { a: 'admin' }, [notIn('a', ['admin', 'user'])], false],
  ['not-in: non-member', { a: 'guest' }, [notIn('a', ['admin', 'user'])], true],
  ['not-in: empty array', { a: 'x' }, [notIn('a', [])], true],
  ['not-in: non-array operand is false', { a: 'guest' }, [notIn('a', 'admin')], false],

  // missing source value (never written to the engine / absent from the JS values map)
  ['missing field: equals string', {}, [eq('a', 'x')], false],
  ['missing field: not-equals string', {}, [neq('a', 'x')], true],
  ['missing field: contains', {}, [contains('a', 'x')], false],
  ['missing field: greater-than', {}, [gt('a', 0)], false],
  ['missing field: in', {}, [isIn('a', ['x'])], false],
  ['missing field: not-in', {}, [notIn('a', ['x'])], true],

  // AND composition
  ['and: both true', { a: 'x', b: 5 }, [eq('a', 'x'), gt('b', 1)], true],
  ['and: first false', { a: 'y', b: 5 }, [eq('a', 'x'), gt('b', 1)], false],
  ['and: second false', { a: 'x', b: 0 }, [eq('a', 'x'), gt('b', 1)], false],
  ['and: same field range', { a: 5 }, [gt('a', 1), lt('a', 10)], true],
  ['and: same field out of range', { a: 50 }, [gt('a', 1), lt('a', 10)], false],
  ['and: three-way with in / not-in', { a: 'admin', b: 3 }, [isIn('a', ['admin']), notIn('b', [1, 2]), neq('a', 'root')], true],
];

describe('FormEngine (WASM) ↔ ConditionEngine (JS) parity', () => {
  let service: FormEngineService;
  const handles: FormEngineHandle[] = [];

  async function build(fields: FormFieldConfig[]): Promise<FormEngineHandle> {
    const handle = await service.createForm(fields);
    handles.push(handle);
    return handle;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    service = TestBed.inject(FormEngineService);
  });

  afterEach(() => {
    for (const h of handles.splice(0)) h.dispose();
  });

  describe.each(CASES)('%s', (_label, values, conditions, hit) => {
    it('both engines agree on all four axes and match the pinned result', async () => {
      const handle = await build(axisFields(conditions));
      handle.setValues(values);

      const js = jsAxes(conditions, values);
      expect(js).toEqual(expectedAxes(hit));
      expect(engineAxes(handle)).toEqual(js);
    });
  });

  it('a field with no conditions is visible, optional and enabled in both engines', async () => {
    const handle = await build(axisFields([]));
    handle.setValues({ a: 'anything' });
    expect(engineAxes(handle)).toEqual(jsAxes([], { a: 'anything' }));
    expect(engineAxes(handle)).toEqual(expectedAxes(true, false));
  });

  describe('composition', () => {
    it('hideWhen wins over showWhen when both match', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [eq('a', 'x')], hideWhen: [eq('a', 'x')] })]);
      handle.setValues({ a: 'x' });
      expect(handle.isVisible('t')).toBe(false);
    });

    it('showWhen still decides when hideWhen does not match', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [isIn('a', ['x', 'y'])], hideWhen: [eq('a', 'y')] })]);
      handle.setValues({ a: 'x' });
      expect(handle.isVisible('t')).toBe(true);
      handle.setValues({ a: 'y' });
      expect(handle.isVisible('t')).toBe(false);
      handle.setValues({ a: 'z' });
      expect(handle.isVisible('t')).toBe(false);
    });

    it('baseline required / disabled stay on regardless of their conditions (baseline OR condition)', async () => {
      const handle = await build([
        field('a'),
        field('t', { required: true, disabled: true, requiredWhen: [eq('a', 'x')], disabledWhen: [eq('a', 'x')] }),
      ]);
      handle.setValues({ a: 'nope' });
      expect(handle.isRequired('t')).toBe(true);
      expect(handle.isDisabled('t')).toBe(true);
    });

    it('each axis is independent of the others', async () => {
      const handle = await build([
        field('a'),
        field('t', { showWhen: [eq('a', 1)], requiredWhen: [eq('a', 2)], disabledWhen: [eq('a', 3)] }),
      ]);
      handle.setValues({ a: 2 });
      expect([handle.isVisible('t'), handle.isRequired('t'), handle.isDisabled('t')]).toEqual([false, true, false]);
      handle.setValues({ a: 3 });
      expect([handle.isVisible('t'), handle.isRequired('t'), handle.isDisabled('t')]).toEqual([false, false, true]);
    });
  });

  describe('transitions', () => {
    it('setValue emits only the axes that flipped, keyed by field name', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [eq('a', 'x')], requiredWhen: [eq('a', 'x')] })]);
      expect(handle.setValue('a', 'x')).toEqual(
        expect.arrayContaining([
          { kind: 'shown', field: 't' },
          { kind: 'required', field: 't', value: true },
        ]),
      );
      // Same value again: no transition.
      expect(handle.setValue('a', 'x')).toEqual([]);
      // Change that keeps every axis where it is: no transition.
      const handle2 = await build([field('a'), field('t', { showWhen: [isIn('a', ['x', 'y'])] })]);
      handle2.setValue('a', 'x');
      expect(handle2.setValue('a', 'y')).toEqual([]);
    });

    it('setValue back emits the opposite transitions', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [eq('a', 'x')], disabledWhen: [eq('a', 'x')] })]);
      handle.setValue('a', 'x');
      expect(handle.setValue('a', 'y')).toEqual(
        expect.arrayContaining([
          { kind: 'hidden', field: 't' },
          { kind: 'disabled', field: 't', value: false },
        ]),
      );
    });

    it('unknown keys are ignored by setValue / setValues and read as the defaults', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [eq('a', 'x')] })]);
      expect(handle.setValue('nope', 'x')).toEqual([]);
      expect(handle.setValues({ nope: 'x' })).toEqual([]);
      expect(handle.isVisible('nope')).toBe(true);
      expect(handle.isRequired('nope')).toBe(false);
      expect(handle.isDisabled('nope')).toBe(false);
    });

    it('a disposed handle returns safe defaults instead of touching freed WASM memory', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [eq('a', 'x')], requiredWhen: [eq('a', 'z')] })]);
      handle.dispose();
      expect(handle.isDisposed).toBe(true);
      expect(handle.fieldCount).toBe(0);
      expect(handle.isVisible('t')).toBe(true);
      expect(handle.isRequired('t')).toBe(false);
      expect(handle.setValue('a', 'x')).toEqual([]);
      expect(handle.recomputeAll()).toEqual([]);
    });
  });

  describe('function operator', () => {
    type Pred = (v: unknown, values: Record<string, unknown>) => boolean;
    const fn = (f: string, value: Pred): ConditionalLogic => ({ field: f, operator: 'function', value });

    it.each<[string, Record<string, unknown>, Pred, boolean]>([
      ['predicate on the watched value (true)', { a: 'go', b: 1 }, (v) => v === 'go', true],
      ['predicate on the watched value (false)', { a: 'stop', b: 1 }, (v) => v === 'go', false],
      ['predicate reading other form values', { a: 'go', b: 7 }, (_v, vs) => vs['b'] === 7, true],
      ['truthy non-boolean return is coerced', { a: 'go', b: 1 }, (v) => (v as string).length as unknown as boolean, true],
      [
        'throwing predicate is false',
        { a: 'go', b: 1 },
        () => {
          throw new Error('boom');
        },
        false,
      ],
    ])('%s', async (_label, values, predicate, hit) => {
      const conditions = [fn('a', predicate)];
      const handle = await build(axisFields(conditions));
      handle.bindValuesGetter(() => values);
      handle.setValues(values);

      const js = jsAxes(conditions, values);
      expect(js).toEqual(expectedAxes(hit));
      expect(engineAxes(handle)).toEqual(js);
    });

    it('recomputeAll re-checks predicates that read state the engine does not track', async () => {
      let external = false;
      const handle = await build([field('a'), field('t', { showWhen: [fn('a', () => external)] })]);
      handle.bindValuesGetter(() => ({ a: 'x' }));
      handle.setValues({ a: 'x' });
      expect(handle.isVisible('t')).toBe(false);

      external = true;
      expect(handle.recomputeAll()).toEqual([{ kind: 'shown', field: 't' }]);
      expect(handle.isVisible('t')).toBe(true);
    });

    it('predicates see undefined + {} when no values getter is bound', async () => {
      const seen: unknown[] = [];
      const handle = await build([
        field('a'),
        field('t', {
          showWhen: [
            fn('a', (v, vs) => {
              seen.push([v, vs]);
              return true;
            }),
          ],
        }),
      ]);
      handle.recomputeAll();
      expect(seen.at(-1)).toEqual([undefined, {}]);
    });

    // Regression: the engine's initial pass runs before the predicates are registered; a first write that
    // changed nothing used to leave `function` conditions at `false` while the JS engine evaluated them.
    it('function predicates are evaluated once the form is created, even when the initial values do not change anything', async () => {
      const handle = await build([field('a'), field('t', { showWhen: [fn('a', () => true)] })]);
      handle.bindValuesGetter(() => ({ a: null }));
      // `null` equals the engine's initial value, so set_values sees no change.
      handle.setValues({ a: null });
      expect(handle.isVisible('t')).toBe(ConditionEngine.evaluateConditions([fn('a', () => true)], { a: null }));
    });
  });

  // Both engines share one value model (`normalizeConditionValue`): `undefined` is null, a Date is
  // its timestamp, arrays compare item by item, NaN equals nothing. These used to diverge: the wire
  // collapsed Date / NaN / Infinity / undefined to null while the JS engine compared with `===`.
  describe('value edge cases', () => {
    it.each<[string, Record<string, unknown>, ConditionalLogic[]]>([
      ['different Date objects compared with equals', { a: new Date(2026, 0, 1) }, [eq('a', new Date(2025, 0, 1))]],
      ['a set Date field compared with not-equals null', { a: new Date(2026, 0, 1) }, [neq('a', null)]],
      ['Infinity compared with greater-than', { a: Infinity }, [gt('a', 5)]],
      ['NaN compared with equals NaN', { a: NaN }, [eq('a', NaN)]],
      ['missing field compared with equals null', {}, [eq('a', null)]],
      ['structurally equal arrays compared with equals', { a: ['x'] }, [eq('a', ['x'])]],
      ['equal Date values held in different objects', { a: new Date(2026, 0, 1) }, [eq('a', new Date(2026, 0, 1))]],
      ['a Date compared with greater-than another Date', { a: new Date(2026, 0, 1) }, [gt('a', new Date(2025, 0, 1))]],
      ['a Date inside an in-list', { a: new Date(2026, 0, 1) }, [{ field: 'a', operator: 'in', value: [new Date(2026, 0, 1)] }]],
      ['an unset Date field compared with not-equals null', { a: null }, [neq('a', null)]],
    ])('%s', async (_label, values, conditions) => {
      const handle = await build(axisFields(conditions));
      handle.setValues(values);
      expect(engineAxes(handle)).toEqual(jsAxes(conditions, values));
    });
  });
});
