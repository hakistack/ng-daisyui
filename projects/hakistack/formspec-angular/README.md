# @hakistack/formspec-angular

Official Angular adapter for [`@hakistack/formspec`](../formspec/README.md): render, walk and bind schema-driven forms
with signals. The formspec session owns all state; Angular only projects it, so there is one source of truth and no
emission loops.

| Entry point | Peer dependencies | Contents |
|---|---|---|
| `@hakistack/formspec-angular` | `@angular/core`, `@angular/common`, `@hakistack/formspec` | `injectFormspecSession`, `FormspecSessionRef`, `<fs-form>`, `<fs-wizard>`, `provideFormspec`, native accessible widgets |
| `@hakistack/formspec-angular/forms` | + `@angular/forms` (optional) | `bindFormControl`, `formspecValidator`, `[fsBind]` directive |
| `@hakistack/formspec-angular/daisyui` | + `@hakistack/ng-daisyui` (optional) | `provideFormspecDaisyUi()`: daisyUI classes, `hk-select`, `hk-datepicker` |

Installing the main entry never requires `@angular/forms`, ng-daisyui, Tailwind or daisyUI.

## Usage

```ts
import { Component } from '@angular/core';
import { createFormSessionSync } from '@hakistack/formspec';
import { FsFormComponent, FsWizardComponent, injectFormspecSession, type FormspecSubmitEvent } from '@hakistack/formspec-angular';

@Component({
  selector: 'app-signup',
  imports: [FsFormComponent],
  template: `
    <fs-form [ref]="form" (submitted)="save($event)">
      <button type="submit">Create account</button>
    </fs-form>
  `,
})
export class SignupComponent {
  readonly form = injectFormspecSession(createFormSessionSync(contract), { disposeSession: true });

  save(event: FormspecSubmitEvent) {
    if (event.valid) api.post(event.data);
  }
}
```

- `form.field('/email')` is a signal of the field state (value, visible, enabled, required, issues…).
- `form.valid`, `form.dirty`, `form.data`, `form.tree` are signals.
- `<fs-wizard [ref]="form" (submitted)="save($event)" />` walks the UI schema's `Categorization` on the **same**
  session — switch between `<fs-form>` and `<fs-wizard>` without losing data.

### Widgets

Widgets are chosen by semantic id (`text`, `email`, `select`, `radio`, `toggle`, `date`, …; see formspec
`DEFAULT_WIDGETS`). Register your own, eagerly or lazily:

```ts
provideFormspec({
  widgets: {
    rating: StarsComponent,
    signature: { load: () => import('./signature.component').then((m) => m.SignatureComponent) },
  },
  labels: { add: 'Agregar', remove: 'Quitar', next: 'Siguiente', previous: 'Anterior', submit: 'Enviar' },
  showErrors: 'touched',
});
```

A widget component declares `control = input.required<ControlRender>()` and `ref = input.required<FormspecSessionRef>()`,
reads everything from `control()` and writes with `ref().setValue(control().pointer, value)`. It never validates or
computes anything itself.

### ng-daisyui

```ts
providers: [provideFormspecDaisyUi()]
```

Add the package to your Tailwind sources so the daisyUI classes are generated:

```css
@source "../node_modules/@hakistack/formspec-angular";
```

### Reactive Forms

```ts
const email = new FormControl<string | null>(null);
bindFormControl(form, '/email', email, inject(DestroyRef));
// or in a template: <input [formControl]="email" [fsBind]="'/email'" [fsSession]="form" />
```

### SSR

The engine is synchronous and has no browser dependency: create the session with `createFormSessionSync` on the
server, hydrate with `session.snapshot()` / `restore()`. The renderer uses no `window` / `document` globals.

## License

MIT
