import { Component, viewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { BuilderDocument } from '@hakistack/formspec';

import { FsBuilderComponent } from './builder.component';

@Component({
  imports: [FsBuilderComponent],
  template: `<fs-builder [document]="initial" (changed)="last = $event" (exported)="exported = $event" />`,
})
class Host {
  readonly builder = viewChild.required(FsBuilderComponent);
  last: BuilderDocument | null = null;
  exported = '';
  readonly initial = {
    schema: {
      type: 'object',
      properties: {
        qty: { type: 'number', title: 'Qty' },
        price: { type: 'number', title: 'Price' },
        total: { type: 'number', 'x-computed': { mul: [{ ref: '/qty' }, { ref: '/price' }] } },
      },
    },
  };
}

async function setup(): Promise<{ f: ComponentFixture<Host>; b: FsBuilderComponent; root: HTMLElement }> {
  TestBed.configureTestingModule({ imports: [Host] });
  const f = TestBed.createComponent(Host);
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
  return { f, b: f.componentInstance.builder(), root: f.nativeElement as HTMLElement };
}

const button = (root: HTMLElement, text: string) => [...root.querySelectorAll('button')].find((x) => x.textContent?.trim() === text)!;
async function settle(f: ComponentFixture<unknown>) {
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
}

describe('fs-builder', () => {
  it('loads a contract, adds fields from the palette and undoes', async () => {
    const { f, b, root } = await setup();
    expect(root.querySelectorAll('fs-builder-node').length).toBeGreaterThan(3);
    button(root, 'Text').click();
    await settle(f);
    expect(Object.keys(b.doc().schema.properties ?? {})).toEqual(['qty', 'price', 'total', 'text1']);
    expect(JSON.stringify(b.doc().uiSchema)).toContain('#/properties/text1');
    button(root, 'Undo').click();
    await settle(f);
    expect(Object.keys(b.doc().schema.properties ?? {})).toEqual(['qty', 'price', 'total']);
    button(root, 'Redo').click();
    await settle(f);
    expect(f.componentInstance.last?.schema.properties).toHaveProperty('text1');
  });

  it('inspects the selection: rename rewrites references, deletion of a referenced field is refused', async () => {
    const { f, b, root } = await setup();
    const qtyId = root.querySelector('[data-type="Control"] button')!;
    (qtyId as HTMLButtonElement).click();
    await settle(f);
    const key = root.querySelector<HTMLInputElement>('section[aria-label="Inspector"] input')!;
    key.value = 'quantity';
    key.dispatchEvent(new Event('change'));
    await settle(f);
    expect(JSON.stringify(b.doc().schema)).toContain('"/quantity"');
    expect(root.textContent).toContain('computed-ref');
    root.querySelector<HTMLButtonElement>('[aria-label^="Delete"]')!.click();
    await settle(f);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('refer');
    expect(b.doc().schema.properties).toHaveProperty('quantity');
  });

  it('adds a visual rule and previews the compiled form with the rule applied', async () => {
    const { f, b, root } = await setup();
    (root.querySelectorAll('[data-type="Control"] button')[1] as HTMLButtonElement).click();
    await settle(f);
    const selects = root.querySelectorAll<HTMLSelectElement>('fieldset select');
    selects[1].value = '/qty';
    selects[1].dispatchEvent(new Event('change'));
    selects[2].value = '>';
    selects[2].dispatchEvent(new Event('change'));
    const value = root.querySelector<HTMLInputElement>('fieldset input')!;
    value.value = '0';
    value.dispatchEvent(new Event('input'));
    await settle(f);
    button(root, 'Add rule').click();
    await settle(f);
    expect(JSON.stringify(b.doc().uiSchema)).toContain('"effect":"SHOW"');
    button(root, 'Preview form').click();
    await settle(f);
    expect(root.querySelector('fs-form [data-pointer="/qty"]')).not.toBeNull();
    expect(root.querySelector('fs-form [data-pointer="/price"]')).toBeNull();
  });

  it('code mode edits the same document and rejects invalid contracts', async () => {
    const { f, b, root } = await setup();
    button(root, 'Code').click();
    await settle(f);
    const area = root.querySelector<HTMLTextAreaElement>('textarea')!;
    const doc = JSON.parse(area.value);
    doc.schema.properties.note = { type: 'string' };
    area.value = JSON.stringify(doc);
    area.dispatchEvent(new Event('input'));
    button(root, 'Apply').click();
    await settle(f);
    expect(b.doc().schema.properties).toHaveProperty('note');
    area.value = '{ "schema": { "type": 7 } }';
    area.dispatchEvent(new Event('input'));
    button(root, 'Apply').click();
    await settle(f);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(b.doc().schema.properties).toHaveProperty('note');
    button(root, 'Export').click();
    expect(JSON.parse(f.componentInstance.exported).schema.properties).toHaveProperty('note');
  });
});

describe('fs-builder expression editor', () => {
  it('makes a field computed and edits the formula visually', async () => {
    const { f, b, root } = await setup();
    (root.querySelectorAll('[data-type="Control"] button')[1] as HTMLButtonElement).click();
    await settle(f);
    button(root, 'Make computed').click();
    await settle(f);
    expect(b.doc().schema.properties?.['price']).toMatchObject({ 'x-computed': { ref: '/qty' } });
    const kind = root.querySelector<HTMLSelectElement>('select[aria-label="Computed value: kind"]')!;
    kind.value = 'mul';
    kind.dispatchEvent(new Event('change'));
    await settle(f);
    expect(b.doc().schema.properties?.['price']).toMatchObject({ 'x-computed': { mul: [{ ref: '/qty' }, 1] } });
    button(root, 'Remove computed').click();
    await settle(f);
    expect(b.doc().schema.properties?.['price']).not.toHaveProperty('x-computed');
  });
});
