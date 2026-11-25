import { Component, input, signal, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { createFormSessionSync, type ControlRender, type FormSession, type UiSchema } from '@hakistack/formspec';

import { provideFormspec } from './config';
import { FsFormComponent, type FormspecSubmitEvent } from './renderer';
import { FormspecSessionRef, injectFormspecSession } from './session-ref';
import { FsWizardComponent } from './wizard';

const schema = {
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', title: 'Name', minLength: 2 },
    age: { type: 'integer', title: 'Age', minimum: 0 },
    plan: {
      type: 'string',
      title: 'Plan',
      oneOf: [
        { const: 'free', title: 'Free' },
        { const: 'pro', title: 'Pro' },
      ],
    },
    employed: { type: 'boolean', title: 'Employed' },
    employer: { type: 'string', title: 'Employer' },
    items: {
      type: 'array',
      title: 'Items',
      items: {
        type: 'object',
        properties: {
          qty: { type: 'number', title: 'Qty', default: 1 },
          price: { type: 'number', title: 'Price' },
          total: { type: 'number', title: 'Total', 'x-computed': { mul: [{ ref: '1/qty' }, { ref: '1/price' }] } },
        },
      },
    },
    sum: { type: 'number', title: 'Sum', 'x-computed': { sum: { path: '/items/*/total' } } },
  },
};

const ui: UiSchema = {
  type: 'VerticalLayout',
  elements: [
    { type: 'Control', scope: '#/properties/name' },
    { type: 'Control', scope: '#/properties/age' },
    { type: 'Control', scope: '#/properties/plan' },
    { type: 'Control', scope: '#/properties/employed' },
    {
      type: 'Group',
      label: 'Job',
      rule: { effect: 'SHOW', condition: { scope: '#/properties/employed', schema: { const: true } } },
      elements: [{ type: 'Control', scope: '#/properties/employer' }],
    },
    { type: 'Control', scope: '#/properties/items' },
    { type: 'Control', scope: '#/properties/sum' },
  ],
};

@Component({
  imports: [FsFormComponent],
  template: `<fs-form [ref]="ref" (submitted)="last.set($event)"><button type="submit">Send</button></fs-form>`,
})
class FormHost {
  readonly session = createFormSessionSync({ schema, uiSchema: ui }, { data: { items: [{ qty: 2, price: 3 }] } });
  readonly ref = injectFormspecSession(this.session);
  readonly last = signal<FormspecSubmitEvent | null>(null);
}

async function render<T>(type: Type<T>, providers: unknown[] = []): Promise<ComponentFixture<T>> {
  TestBed.configureTestingModule({ imports: [type], providers: providers as never[] });
  const fixture = TestBed.createComponent(type);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

function el<T extends HTMLElement = HTMLElement>(fixture: ComponentFixture<unknown>, selector: string): T {
  const found = (fixture.nativeElement as HTMLElement).querySelector<T>(selector);
  if (!found) throw new Error(`No element for ${selector}`);
  return found;
}

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

async function settle(fixture: ComponentFixture<unknown>) {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('fs-form', () => {
  it('renders accessible controls bound to the session', async () => {
    const f = await render(FormHost);
    const name = el<HTMLInputElement>(f, '[data-pointer="/name"] input');
    const label = el<HTMLLabelElement>(f, '[data-pointer="/name"] label');
    expect(label.htmlFor).toBe(name.id);
    expect(name.required).toBe(true);
    type(name, 'Ada');
    expect(f.componentInstance.session.get('/name')).toBe('Ada');
    type(name, '');
    expect(f.componentInstance.session.get('/name')).toBeUndefined();
  });

  it('shows issues after blur with aria wiring', async () => {
    const f = await render(FormHost);
    const name = el<HTMLInputElement>(f, '[data-pointer="/name"] input');
    expect(name.getAttribute('aria-invalid')).toBeNull();
    name.dispatchEvent(new Event('blur'));
    await settle(f);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    const errorsId = name.getAttribute('aria-describedby')!;
    expect((f.nativeElement as HTMLElement).querySelector(`#${errorsId}`)?.textContent).toContain('required');
  });

  it('converts numbers and options to contract values', async () => {
    const f = await render(FormHost);
    type(el<HTMLInputElement>(f, '[data-pointer="/age"] input'), '42');
    expect(f.componentInstance.session.get('/age')).toBe(42);
    const select = el<HTMLSelectElement>(f, '[data-pointer="/plan"] select');
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(f.componentInstance.session.get('/plan')).toBe('pro');
  });

  it('applies rules: hidden groups appear when their condition holds', async () => {
    const f = await render(FormHost);
    expect((f.nativeElement as HTMLElement).querySelector('[data-pointer="/employer"]')).toBeNull();
    const box = el<HTMLInputElement>(f, '[data-pointer="/employed"] input');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle(f);
    expect((f.nativeElement as HTMLElement).querySelector('[data-pointer="/employer"]')).not.toBeNull();
  });

  it('renders arrays with computed rows and add / remove actions', async () => {
    const f = await render(FormHost);
    expect(el(f, '[data-pointer="/items/0/total"] output').textContent?.trim()).toBe('6');
    expect(el(f, '[data-pointer="/sum"] output').textContent?.trim()).toBe('6');
    const add = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add')!;
    add.click();
    await settle(f);
    expect(f.componentInstance.session.get('/items/1')).toEqual({ qty: 1 });
    type(el<HTMLInputElement>(f, '[data-pointer="/items/1/price"] input'), '10');
    await settle(f);
    expect(el(f, '[data-pointer="/sum"] output').textContent?.trim()).toBe('16');
    const remove = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Remove')[0];
    remove.click();
    await settle(f);
    expect(f.componentInstance.session.get('/sum')).toBe(10);
  });

  it('emits submitted with the validation result and touches everything when invalid', async () => {
    const f = await render(FormHost);
    el<HTMLButtonElement>(f, 'button[type="submit"]').click();
    await settle(f);
    expect(f.componentInstance.last()?.valid).toBe(false);
    expect(el<HTMLInputElement>(f, '[data-pointer="/name"] input').getAttribute('aria-invalid')).toBe('true');
    f.componentInstance.session.setValue('/name', 'Ada');
    el<HTMLButtonElement>(f, 'button[type="submit"]').click();
    expect(f.componentInstance.last()).toMatchObject({ valid: true, data: { name: 'Ada', sum: 6 } });
  });
});

@Component({ selector: 'test-stars', template: `<span class="stars" [attr.data-pointer]="control().pointer">{{ control().value }}</span>` })
class StarsWidget {
  readonly control = input.required<ControlRender>();
  readonly ref = input.required<FormspecSessionRef>();
}

@Component({
  imports: [FsFormComponent],
  template: `<fs-form [ref]="ref" />`,
})
class LazyHost {
  readonly ref = injectFormspecSession(
    createFormSessionSync(
      {
        schema: { type: 'object', properties: { r: { type: 'integer' } } },
        uiSchema: { type: 'Control', scope: '#/properties/r', options: { widget: 'stars' } },
      },
      { data: { r: 4 } },
    ),
  );
}

describe('widget registry', () => {
  it('renders registered widgets, including lazy ones', async () => {
    const f = await render(LazyHost, [provideFormspec({ widgets: { stars: { load: () => Promise.resolve(StarsWidget) } } })]);
    await new Promise((r) => setTimeout(r));
    await settle(f);
    expect(el(f, '.stars').textContent).toBe('4');
  });
});

const wizardUi: UiSchema = {
  type: 'Categorization',
  elements: [
    {
      type: 'Category',
      label: 'About',
      elements: [
        { type: 'Control', scope: '#/properties/name' },
        { type: 'Control', scope: '#/properties/employed' },
      ],
    },
    {
      type: 'Category',
      label: 'Job',
      rule: { effect: 'SHOW', condition: { expr: { ref: '/employed' } } },
      elements: [{ type: 'Control', scope: '#/properties/employer' }],
    },
    { type: 'Category', label: 'Plan', elements: [{ type: 'Control', scope: '#/properties/plan' }] },
  ],
};

@Component({
  imports: [FsWizardComponent, FsFormComponent],
  template: `
    @if (mode() === 'wizard') {
      <fs-wizard [ref]="ref" (submitted)="last.set($event)" />
    } @else {
      <fs-form [ref]="ref" />
    }
  `,
})
class WizardHost {
  readonly session: FormSession = createFormSessionSync({ schema, uiSchema: wizardUi });
  readonly ref = injectFormspecSession(this.session);
  readonly mode = signal<'wizard' | 'form'>('wizard');
  readonly last = signal<FormspecSubmitEvent | null>(null);
}

const buttons = (f: ComponentFixture<unknown>) => [...(f.nativeElement as HTMLElement).querySelectorAll('button')];
const click = (f: ComponentFixture<unknown>, text: string) =>
  buttons(f)
    .find((b) => b.textContent?.trim() === text)!
    .click();

describe('fs-wizard', () => {
  it('walks steps over the same session, skips hidden steps, blocks invalid steps, reviews and submits', async () => {
    const f = await render(WizardHost);
    const steps = () =>
      [...(f.nativeElement as HTMLElement).querySelectorAll('.fs-steps li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(steps()).toEqual(['1 About', '2 Plan', '3 Review']);
    click(f, 'Next');
    await settle(f);
    expect(el(f, '[aria-current="step"]').textContent).toContain('About');
    type(el<HTMLInputElement>(f, '[data-pointer="/name"] input'), 'Ada');
    await settle(f);
    click(f, 'Next');
    await settle(f);
    expect(el(f, '[aria-current="step"]').textContent).toContain('Plan');
    click(f, 'Next');
    await settle(f);
    expect(el(f, 'dl').textContent).toContain('Ada');
    click(f, 'Submit');
    expect(f.componentInstance.last()).toMatchObject({ valid: true, data: { name: 'Ada' } });
    f.componentInstance.mode.set('form');
    await settle(f);
    expect(el<HTMLInputElement>(f, '[data-pointer="/name"] input').value).toBe('Ada');
  });
});

@Component({ selector: 'test-route-child', imports: [FsFormComponent], template: `<fs-form [ref]="ref" />` })
class RouteChild {
  readonly ref = injectFormspecSession(
    createFormSessionSync({ schema: { type: 'object', required: ['a'], properties: { a: { type: 'string', title: 'A' } } } }),
  );
}

describe('provideFormspec in a child environment (lazy route)', () => {
  it('layers the child features over the parent configuration', async () => {
    const { ApplicationRef, createComponent, createEnvironmentInjector, EnvironmentInjector } = await import('@angular/core');
    TestBed.configureTestingModule({ providers: [provideFormspec({ labels: { add: 'Agregar' } })] });
    const parent = TestBed.inject(EnvironmentInjector);
    const child = createEnvironmentInjector([provideFormspec({ classes: { input: 'route-input' } })], parent);
    const { FORMSPEC_CONFIG } = await import('./config');
    const config = child.get(FORMSPEC_CONFIG);
    expect(config.classes.input).toBe('route-input');
    expect(config.labels.add).toBe('Agregar');
    expect(TestBed.inject(FORMSPEC_CONFIG).classes.input).toBe('fs-input');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ref = createComponent(RouteChild, { environmentInjector: child, hostElement: host });
    TestBed.inject(ApplicationRef).attachView(ref.hostView);
    ref.changeDetectorRef.detectChanges();
    expect(host.querySelector('input')?.className).toBe('route-input');
    const hidden = host.querySelector('.fs-visually-hidden') as HTMLElement;
    expect(getComputedStyle(hidden).position).toBe('absolute');
    ref.destroy();
    host.remove();
  });
});

@Component({
  imports: [FsFormComponent],
  template: `<fs-form [ref]="ref" (submitted)="last.set($event)"><button type="submit">Send</button></fs-form>`,
})
class ChecksHost {
  readonly calls: string[] = [];
  readonly ref = injectFormspecSession(
    createFormSessionSync(
      {
        schema: {
          type: 'object',
          properties: { user: { type: 'string', title: 'User' } },
          'x-checks': [{ id: 'free', use: 'userFree', args: [{ ref: '/user' }], message: 'Taken', path: '0/user', when: { ref: '/user' } }],
        },
      },
      { plugins: [{ name: 't', version: '1', checks: { userFree: async ([u]) => (this.calls.push(String(u)), u !== 'root') } }] },
    ),
  );
  readonly last = signal<FormspecSubmitEvent | null>(null);
}

describe('async checks in the adapter', () => {
  it('runs a field check on blur and all checks before submitted', async () => {
    const f = await render(ChecksHost);
    const input = el<HTMLInputElement>(f, '[data-pointer="/user"] input');
    type(input, 'root');
    expect(f.componentInstance.calls).toEqual([]);
    input.dispatchEvent(new Event('blur'));
    await new Promise((r) => setTimeout(r));
    await settle(f);
    expect(f.componentInstance.calls).toEqual(['root']);
    expect(el(f, '[data-pointer="/user"]').textContent).toContain('Taken');
    type(input, 'ada');
    el<HTMLButtonElement>(f, 'button[type="submit"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(f.componentInstance.calls).toEqual(['root', 'ada']);
    expect(f.componentInstance.last()).toMatchObject({ valid: true, data: { user: 'ada' } });
  });
});
