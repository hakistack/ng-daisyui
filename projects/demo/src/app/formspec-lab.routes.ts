import { Routes } from '@angular/router';
import { provideFormspecDaisyUi } from '@hakistack/formspec-angular/daisyui';

/**
 * Formspec Lab. `provideFormspecDaisyUi()` returns environment providers, so it is registered on this lazy route
 * (not on the component): the formspec engine, the Angular adapter and its ng-daisyui widgets load with the lab
 * only. Routed in the docs app (daisyUI 5) only — the widget classes are daisyUI 5 spellings.
 */
export const FORMSPEC_LAB_ROUTES: Routes = [
  {
    path: '',
    providers: [provideFormspecDaisyUi()],
    loadComponent: () => import('@shared-demos/demos/formspec-lab-demo.component').then((m) => m.FormspecLabDemoComponent),
  },
];
