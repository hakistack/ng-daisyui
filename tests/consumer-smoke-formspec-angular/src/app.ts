import { ChangeDetectionStrategy, Component, type ApplicationConfig } from '@angular/core';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';
import { provideRouter, RouterOutlet } from '@angular/router';
import { createFormSessionSync } from '@hakistack/formspec';
import { FsFormComponent, FsWizardComponent, injectFormspecSession, provideFormspec } from '@hakistack/formspec-angular';

const contract = {
  schema: {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', title: 'Name' },
      qty: { type: 'number', title: 'Quantity' },
      price: { type: 'number', title: 'Price' },
      total: { type: 'number', title: 'Total', 'x-computed': { mul: [{ ref: '/qty' }, { ref: '/price' }] } },
    },
  },
  uiSchema: {
    type: 'Categorization',
    options: { variant: 'sections' },
    elements: [
      { type: 'Category', label: 'Who', elements: [{ type: 'Control', scope: '#/properties/name' }] },
      {
        type: 'Category',
        label: 'Order',
        elements: ['qty', 'price', 'total'].map((k) => ({ type: 'Control', scope: `#/properties/${k}` })),
      },
    ],
  },
};

@Component({
  selector: 'app-form-page',
  imports: [FsFormComponent, FsWizardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-form [ref]="form"><button type="submit">Save</button></fs-form>
    <fs-wizard [ref]="form" />
  `,
})
export class FormPage {
  readonly form = injectFormspecSession(createFormSessionSync(contract, { data: { name: 'Ada', qty: 2, price: 3 } }), {
    disposeSession: true,
  });
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
})
export class App {}

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter([{ path: '', component: FormPage }]),
    provideClientHydration(withEventReplay()),
    provideFormspec({ labels: { next: 'Siguiente' } }),
  ],
};
