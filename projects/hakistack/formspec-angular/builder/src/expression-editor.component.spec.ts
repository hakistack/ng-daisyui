import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Expr } from '@hakistack/formspec';

import { FsExpressionEditorComponent, kindOf } from './expression-editor.component';

@Component({
  imports: [FsExpressionEditorComponent],
  template: `<fs-expression-editor [value]="expr()" [pointers]="pointers" [root]="true" (valueChange)="expr.set($event)" />`,
})
class Host {
  readonly expr = signal<Expr | undefined>({ ref: '/qty' });
  readonly pointers = ['/qty', '/price', '/items'];
}

async function settle(f: ComponentFixture<unknown>) {
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
}

function change(el: HTMLSelectElement | HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('change'));
}

describe('fs-expression-editor', () => {
  it('classifies expressions', () => {
    expect(kindOf(3)).toBe('number');
    expect(kindOf({ ref: '/a' })).toBe('ref');
    expect(kindOf({ sum: { path: '/items/*/x' } })).toBe('sum');
    expect(kindOf({ lookup: { table: {}, keys: [] } })).toBe('json');
  });

  it('builds qty × price visually, without writing JSON', async () => {
    TestBed.configureTestingModule({ imports: [Host] });
    const f = TestBed.createComponent(Host);
    await settle(f);
    const root = f.nativeElement as HTMLElement;
    change(root.querySelector('select[aria-label="Expression: kind"]')!, 'mul');
    await settle(f);
    expect(f.componentInstance.expr()).toEqual({ mul: [{ ref: '/qty' }, 1] });
    change(root.querySelector('select[aria-label="Expression › 2: kind"]')!, 'ref');
    await settle(f);
    change(root.querySelector('select[aria-label="Expression › 2: field"]')!, '/price');
    await settle(f);
    expect(f.componentInstance.expr()).toEqual({ mul: [{ ref: '/qty' }, { ref: '/price' }] });
  });

  it('edits aggregates over a path, cases and comparisons, and reports compile errors', async () => {
    TestBed.configureTestingModule({ imports: [Host] });
    const f = TestBed.createComponent(Host);
    await settle(f);
    const root = f.nativeElement as HTMLElement;
    change(root.querySelector('select[aria-label="Expression: kind"]')!, 'sum');
    await settle(f);
    change(root.querySelector('input[aria-label="Expression: path"]')!, '/items/*/total');
    await settle(f);
    expect(f.componentInstance.expr()).toEqual({ sum: { path: '/items/*/total' } });
    change(root.querySelector('select[aria-label="Expression: kind"]')!, 'cases');
    await settle(f);
    expect(f.componentInstance.expr()).toEqual({ cases: [{ when: true, then: '' }, { else: '' }] });
    change(root.querySelector('select[aria-label="Expression › when 1: kind"]')!, 'compare');
    await settle(f);
    change(root.querySelector('select[aria-label="Expression › when 1: operator"]')!, '>');
    await settle(f);
    expect(f.componentInstance.expr()).toEqual({ cases: [{ when: { compare: [{ ref: '/qty' }, '>', ''] }, then: '' }, { else: '' }] });
    f.componentInstance.expr.set({ ref: '/items/*/x' });
    await settle(f);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Wildcards');
  });
});
