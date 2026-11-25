import { describe, expect, it, vi } from 'vitest';

import { compileForm } from '../plan/compile.js';
import { createFormSessionSync } from '../engine/create.js';
import type { FormspecPlugin } from './session.js';

const schema = {
  type: 'object',
  properties: { email: { type: 'string' }, country: { type: 'string' }, vat: { type: 'string' } },
  'x-checks': [
    {
      id: 'email-free',
      use: 'emailAvailable',
      args: [{ ref: '/email' }],
      message: 'Already registered',
      path: '0/email',
      when: { ref: '/email' },
    },
    {
      id: 'vat-valid',
      use: 'vatValid',
      args: [{ ref: '/country' }, { ref: '/vat' }],
      message: 'Invalid VAT',
      path: '0/vat',
      when: { all: [{ ref: '/country' }, { ref: '/vat' }] },
      timeoutMs: 50,
    },
  ],
};

function setup(overrides: Partial<Record<string, (args: readonly unknown[], ctx: { signal: AbortSignal }) => unknown>> = {}) {
  const taken = new Set(['ada@example.com']);
  const emailAvailable = vi.fn(async ([email]: readonly unknown[]) => !taken.has(email as string));
  const vatValid = vi.fn(async ([country, vat]: readonly unknown[]) =>
    String(vat).startsWith(String(country)) ? true : `VAT must start with ${country}`,
  );
  const plugin: FormspecPlugin = { name: 'acme', version: '1.0.0', checks: { emailAvailable, vatValid, ...overrides } as never };
  const session = createFormSessionSync({ schema }, { plugins: [plugin] });
  return { session, emailAvailable, vatValid };
}

describe('async checks (x-checks)', () => {
  it('requires the check to be registered, at compile time and when opening', () => {
    expect(compileForm({ schema }).diagnostics.map((d) => d.code)).toContain('UNKNOWN_OPERATION');
    const plan = compileForm({ schema, pluginChecks: ['emailAvailable', 'vatValid'] });
    expect(() => createFormSessionSync(plan)).toThrow(/no plugin provides it/);
  });

  it('never runs on writes; runs on demand; reports failures as x-checks issues', async () => {
    const { session, emailAvailable } = setup();
    session.setValue('/email', 'ada@example.com');
    expect(emailAvailable).not.toHaveBeenCalled();
    expect(session.validate().valid).toBe(true);
    const issues = await session.runChecks();
    expect(issues).toEqual([
      expect.objectContaining({
        pointer: '/email',
        keyword: 'x-checks',
        source: 'check',
        ruleId: 'email-free',
        message: 'Already registered',
      }),
    ]);
    expect(session.validate().valid).toBe(false);
    expect(session.field('/email').issues).toHaveLength(1);
  });

  it('caches by argument values and invalidates when they change', async () => {
    const { session, emailAvailable } = setup();
    session.setValue('/email', 'ada@example.com');
    await session.runChecks();
    await session.runChecks();
    expect(emailAvailable).toHaveBeenCalledTimes(1);
    session.setValue('/email', 'grace@example.com');
    expect(session.validate().valid).toBe(true);
    expect(session.checkStatus()).toEqual({ total: 1, done: 0, running: 0 });
    expect((await session.validateAsync()).valid).toBe(true);
    expect(emailAvailable).toHaveBeenCalledTimes(2);
  });

  it('shares one call between concurrent runs and uses messages returned by the check', async () => {
    const { session, vatValid } = setup();
    session.patch({ '/country': 'MX', '/vat': 'US123' });
    const [a, b] = await Promise.all([session.runChecks(), session.runChecks({ pointers: ['/vat'] })]);
    expect(vatValid).toHaveBeenCalledTimes(1);
    expect(a[0].message).toBe('VAT must start with MX');
    expect(b).toHaveLength(1);
  });

  it('times out and fails closed by default; onError: pass is opt-in', async () => {
    const { session } = setup({ vatValid: () => new Promise(() => {}) });
    session.patch({ '/country': 'MX', '/vat': 'MX1' });
    const issues = await session.runChecks();
    expect(issues.map((i) => i.ruleId)).toEqual(['vat-valid']);
    expect(session.diagnostics.map((d) => d.code)).toContain('CHECK_FAILED');

    const passing = createFormSessionSync(
      {
        schema: {
          type: 'object',
          properties: { a: { type: 'string' } },
          'x-checks': [{ id: 'x', use: 'boom', args: [], message: 'm', onError: 'pass' }],
        },
      },
      { plugins: [{ name: 'p', version: '1', checks: { boom: () => Promise.reject(new Error('network')) } }] },
    );
    expect(await passing.runChecks()).toEqual([]);
  });

  it('cancellation discards late results; dispose aborts running checks', async () => {
    let seen: AbortSignal | undefined;
    const { session } = setup({
      emailAvailable: (_args, ctx) => ((seen = ctx.signal), new Promise((r) => setTimeout(() => r(false), 30))),
    });
    session.setValue('/email', 'x@y.z');
    const controller = new AbortController();
    const run = session.runChecks({ signal: controller.signal });
    controller.abort();
    expect(await run).toEqual([]);
    expect(seen?.aborted).toBe(true);
    expect(session.checkStatus().done).toBe(0);
    const again = session.runChecks();
    session.dispose();
    await again;
    expect(seen?.aborted).toBe(true);
  });

  it('emits a check change so UIs refresh when a result arrives', async () => {
    const { session } = setup();
    const reasons: string[] = [];
    session.subscribe((c) => reasons.push(c.reason));
    session.setValue('/email', 'ada@example.com');
    await session.runChecks();
    expect(reasons).toEqual(['write', 'check', 'check']);
  });
});
