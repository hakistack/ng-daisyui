import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: '`@hakistack/formspec-angular` renders a formspec session in Angular 21 with signals. The session stays the single owner of the data: the adapter turns its change notifications into a `version` signal that computed values depend on, so reads stay fine-grained and there is no Angular-side copy of the data and no emission loop.',
      es: '`@hakistack/formspec-angular` renderiza una sesión de formspec en Angular 21 con signals. La sesión sigue siendo la única dueña de los datos: el adaptador convierte sus notificaciones de cambio en un signal `version` del que dependen los valores computados, así que las lecturas son finas y no hay copia de los datos en Angular ni bucles de emisión.',
    },
    {
      en: 'The main entry point needs only `@angular/core`, `@angular/common` and `@hakistack/formspec`. Reactive Forms interop lives in `/forms` and the ng-daisyui look in `/daisyui`, each behind an optional peer dependency.',
      es: 'El entry point principal solo necesita `@angular/core`, `@angular/common` y `@hakistack/formspec`. La interoperabilidad con Reactive Forms vive en `/forms` y el aspecto de ng-daisyui en `/daisyui`, cada uno detrás de una dependencia peer opcional.',
    },
  ],
  sections: [
    {
      id: 'session-ref',
      heading: { en: 'injectFormspecSession and FormspecSessionRef', es: 'injectFormspecSession y FormspecSessionRef' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { createFormSessionSync } from '@hakistack/formspec';
import { injectFormspecSession } from '@hakistack/formspec-angular';

export class ProfileComponent {
  // Call in an injection context (field initializer or constructor).
  protected readonly form = injectFormspecSession(createFormSessionSync({ schema, uiSchema }), { disposeSession: true });

  protected readonly name = this.form.field('/name');     // Signal<FieldState> — create once, read many times
  protected readonly total = this.form.value('/total');   // Signal<JsonValue | undefined>
  protected readonly canSave = computed(() => this.form.valid() && this.form.dirty());
}`,
        },
        {
          kind: 'table',
          head: [
            { en: 'Member', es: 'Miembro' },
            { en: 'What it is', es: 'Qué es' },
          ],
          rows: [
            [
              { en: '`version`, `change`', es: '`version`, `change`' },
              {
                en: 'Bumps on every session change; the last `SessionChange`.',
                es: 'Aumenta con cada cambio de la sesión; el último `SessionChange`.',
              },
            ],
            [
              { en: '`tree`', es: '`tree`' },
              {
                en: '`Signal<RenderResult>` — the semantic render tree the renderer draws.',
                es: '`Signal<RenderResult>`: el árbol de render semántico que dibuja el renderer.',
              },
            ],
            [
              { en: '`validation`, `valid`, `dirty`, `data`', es: '`validation`, `valid`, `dirty`, `data`' },
              {
                en: 'Signals over `session.validate()`, `session.dirty` and `session.data`.',
                es: 'Signals sobre `session.validate()`, `session.dirty` y `session.data`.',
              },
            ],
            [
              { en: '`field(pointer)`, `value(pointer)`', es: '`field(pointer)`, `value(pointer)`' },
              { en: 'Per-location signals.', es: 'Signals por ubicación.' },
            ],
            [
              {
                en: '`setValue`, `patch`, `insertItem`, `removeItem`, `moveItem`, `touch`, `touchAll`, `output`',
                es: '`setValue`, `patch`, `insertItem`, `removeItem`, `moveItem`, `touch`, `touchAll`, `output`',
              },
              { en: 'Delegates to the session (the only way to write).', es: 'Delegan en la sesión (la única forma de escribir).' },
            ],
            [
              { en: '`session`, `widgets`, `destroy()`', es: '`session`, `widgets`, `destroy()`' },
              {
                en: 'The underlying session, the widget registry, and stop listening (the session is not disposed: it may be shared).',
                es: 'La sesión subyacente, el registro de widgets, y dejar de escuchar (la sesión no se libera: puede estar compartida).',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: '`injectFormspecSession` uses the widget registrations from `provideFormspec` and stops listening when the injection context is destroyed (and disposes the session with `disposeSession: true`). For a session opened later (an async contract), build the view with `new FormspecSessionRef(session, createWidgetRegistry(inject(FORMSPEC_CONFIG).registrations))` and call `destroy()` yourself.',
            es: '`injectFormspecSession` usa los registros de widgets de `provideFormspec` y deja de escuchar cuando se destruye el contexto de inyección (y libera la sesión con `disposeSession: true`). Para una sesión que se abre más tarde (un contrato asíncrono), crea la vista con `new FormspecSessionRef(session, createWidgetRegistry(inject(FORMSPEC_CONFIG).registrations))` y llama tú a `destroy()`.',
          },
        },
      ],
    },
    {
      id: 'fs-form',
      heading: { en: '<fs-form>', es: '<fs-form>' },
      blocks: [
        {
          kind: 'code',
          lang: 'html',
          code: `<fs-form [ref]="form" (submitted)="save($event)">
  <button type="submit">Save</button>
  <button type="button" (click)="form.session.reset()">Reset</button>
</fs-form>`,
        },
        {
          kind: 'p',
          text: {
            en: 'Renders the whole tree: layouts, groups, categorizations (tabs), arrays with add / remove / reorder, and one widget per control. **Buttons are yours** — project them. `submitted` fires on every submit with `{ valid, data, issues }` (`data` is `session.output()`); an invalid submit marks every field touched and moves focus to the first invalid control.',
            es: 'Renderiza el árbol completo: layouts, grupos, categorizaciones (pestañas), arrays con añadir / quitar / reordenar, y un widget por control. **Los botones son tuyos**: proyéctalos. `submitted` se emite en cada envío con `{ valid, data, issues }` (`data` es `session.output()`); un envío inválido marca todos los campos como tocados y mueve el foco al primer control inválido.',
          },
        },
      ],
    },
    {
      id: 'fs-wizard',
      heading: { en: '<fs-wizard>', es: '<fs-wizard>' },
      blocks: [
        {
          kind: 'code',
          lang: 'html',
          code: `<fs-wizard
  [ref]="form"
  [options]="{ navigation: 'guided', review: true }"
  [state]="savedStep"
  (stepChange)="savedStep = $event"
  (submitted)="save($event)"
/>`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'A guided walk (`FormWalk`) over the **same session** the form view uses: switching between `<fs-form>` and `<fs-wizard>` never copies or loses data.',
              es: 'Un recorrido guiado (`FormWalk`) sobre **la misma sesión** que usa la vista de formulario: cambiar entre `<fs-form>` y `<fs-wizard>` nunca copia ni pierde datos.',
            },
            {
              en: 'Steps come from the first `Categorization` of the UI schema (or `options.categorization` by id; without one, the top-level elements). Steps hidden by rules are skipped; a review step is appended (`review: false` to drop it).',
              es: 'Los pasos salen del primer `Categorization` del UI schema (o de `options.categorization` por id; si no hay ninguno, de los elementos de primer nivel). Se saltan los pasos ocultos por reglas; se añade un paso de revisión (`review: false` para quitarlo).',
            },
            {
              en: '`navigation: "guided"` (default) moves forward only through valid steps; `"free"` allows any visible step. `order: "priority"` sorts by `options.priority`.',
              es: '`navigation: "guided"` (por defecto) solo avanza por pasos válidos; `"free"` permite cualquier paso visible. `order: "priority"` ordena por `options.priority`.',
            },
            {
              en: 'Each step shows a status (`untouched`, `incomplete`, `invalid`, `complete`) and its issue count; `stepChange` emits a `WalkState` you can store and pass back as `state` to resume.',
              es: 'Cada paso muestra un estado (`untouched`, `incomplete`, `invalid`, `complete`) y su número de errores; `stepChange` emite un `WalkState` que puedes guardar y devolver como `state` para retomar.',
            },
          ],
        },
      ],
    },
    {
      id: 'provide',
      heading: { en: 'provideFormspec: classes, labels, widgets', es: 'provideFormspec: clases, textos, widgets' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          title: 'app.config.ts',
          code: `import { provideFormspec } from '@hakistack/formspec-angular';

export const appConfig: ApplicationConfig = {
  providers: [
    provideFormspec({
      classes: { input: 'my-input', error: 'my-error', buttonPrimary: 'my-button my-button--primary' },
      labels: { add: 'Añadir', remove: 'Quitar', next: 'Siguiente', previous: 'Anterior', stepOf: 'Paso {current} de {total}' },
      showErrors: 'touched',                                     // 'touched' (default) | 'always' | 'never'
      widgets: {
        rating: RatingWidgetComponent,                           // eager
        signature: { load: () => import('./signature.widget').then((m) => m.SignatureWidget) }, // lazy, loaded once
      },
      registrations: [{ id: 'rating', test: { schemaType: 'integer', format: 'rating', rank: 5 } }],
    }),
  ],
};`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'A multi-provider: every `provideFormspec` call adds a feature and later ones override earlier ones. It returns environment providers — use it in `app.config.ts` or on a lazy route (the route’s configuration layers its features over the parent’s), not in a component’s `providers`.',
              es: 'Es un multi-provider: cada llamada a `provideFormspec` añade una característica y las posteriores sustituyen a las anteriores. Devuelve providers de entorno: úsalo en `app.config.ts` o en una ruta diferida (la configuración de la ruta añade sus características sobre la del padre), no en los `providers` de un componente.',
            },
            {
              en: 'Without classes the markup is semantic and unstyled (`fs-*` class names only). Every visible text is a label (`FormspecLabels`), so the renderer translates fully. The screen-reader “(required)” text is visually hidden by the widget’s own styles.',
              es: 'Sin clases, el marcado es semántico y sin estilos (solo nombres de clase `fs-*`). Cada texto visible es una etiqueta (`FormspecLabels`), así que el renderer se traduce por completo. El texto “(required)” para lectores de pantalla queda oculto visualmente con los estilos del propio widget.',
            },
            {
              en: 'A widget registered by id is used for `options.widget: "<id>"` automatically; `registrations` add declarative testers (type, format, options, computed, rank) — serializable, no code testers.',
              es: 'Un widget registrado por id se usa automáticamente con `options.widget: "<id>"`; `registrations` añade testers declarativos (tipo, formato, opciones, calculado, rango): serializables, sin testers de código.',
            },
          ],
        },
      ],
    },
    {
      id: 'custom-widget',
      heading: { en: 'Writing a widget', es: 'Escribir un widget' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { ControlRender } from '@hakistack/formspec';
import { FORMSPEC_CONFIG, domId, showIssues, type FormspecSessionRef } from '@hakistack/formspec-angular';

@Component({
  selector: 'app-rating-widget',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: \`
    @let c = control();
    <fieldset [attr.aria-invalid]="invalid() || null" [attr.aria-describedby]="invalid() ? errorId() : null">
      <legend>{{ c.label }}</legend>
      @for (n of [1, 2, 3, 4, 5]; track n) {
        <label><input type="radio" [name]="id()" [checked]="c.value === n" [disabled]="!c.enabled || c.readOnly"
          (change)="ref().setValue(c.pointer, n)" (blur)="ref().touch(c.pointer)" /> {{ n }}</label>
      }
    </fieldset>
    @if (invalid()) {
      <ul [id]="errorId()">@for (issue of c.issues; track $index) {<li>{{ issue.message }}</li>}</ul>
    }
  \`,
})
export class RatingWidgetComponent {
  readonly control = input.required<ControlRender>();   // value, label, required, enabled, readOnly, issues, choices, options…
  readonly ref = input.required<FormspecSessionRef>();
  private readonly config = inject(FORMSPEC_CONFIG);
  protected readonly id = computed(() => domId(this.control().key));
  protected readonly errorId = computed(() => domId(this.control().key, 'errors'));
  protected readonly invalid = computed(() => showIssues(this.control(), this.config.showErrors));
}`,
        },
        {
          kind: 'p',
          text: {
            en: 'A widget receives two inputs, `control` (a `ControlRender` from the render tree) and `ref`, and writes only through `ref`. The built-in native widgets bind labels with `for`, help and errors with `aria-describedby`, invalid state with `aria-invalid`, and use `fieldset`/`legend` for radio and checkbox groups — keep the same contract in yours.',
            es: 'Un widget recibe dos inputs, `control` (un `ControlRender` del árbol de render) y `ref`, y solo escribe a través de `ref`. Los widgets nativos incluidos enlazan las etiquetas con `for`, la ayuda y los errores con `aria-describedby`, el estado inválido con `aria-invalid`, y usan `fieldset`/`legend` para grupos de radios y checkboxes: mantén el mismo contrato en los tuyos.',
          },
        },
      ],
    },
    {
      id: 'forms-bridge',
      heading: { en: 'Reactive Forms bridge (/forms)', es: 'Puente con Reactive Forms (/forms)' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { FsBindDirective, bindFormControl, formspecValidator } from '@hakistack/formspec-angular/forms';

// Template: any control directive (formControl, formControlName, ngModel) on the element
// <input [formControl]="email" [fsBind]="'/email'" [fsSession]="form" />

// Or in code — returns an unbind function (also unbinds on destroyRef):
const unbind = bindFormControl(this.form, '/email', this.email, inject(DestroyRef));

// Validator view of a location's issues, for controls you do not bind:
const control = new FormControl('', { validators: [formspecValidator(this.form, '/email')] });`,
        },
        {
          kind: 'p',
          text: {
            en: 'The session stays the owner: control edits are written through `setValue` (a rejected write shows up as a `formspecWrite` error), session changes are pushed into the control without emitting, and the control mirrors the location’s issues (`{ formspec: issues }`) and enabled state.',
            es: 'La sesión sigue siendo la dueña: las ediciones del control se escriben con `setValue` (una escritura rechazada aparece como error `formspecWrite`), los cambios de la sesión se envían al control sin emitir, y el control refleja los errores (`{ formspec: issues }`) y el estado habilitado de la ubicación.',
          },
        },
      ],
    },
    {
      id: 'ssr',
      heading: { en: 'SSR and hydration', es: 'SSR e hidratación' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `// Server and client: synchronous, TypeScript engine, works in a field initializer.
const session = createFormSessionSync(plan, { data });

// Hand the state over with Angular's TransferState (or your own storage):
const snap = session.snapshot();   // { format: 'formspec-session/1', planHash, data, initial, touched }
// … on the client
session.restore(snap);             // refuses a snapshot of a different contract`,
        },
        {
          kind: 'p',
          text: {
            en: 'The engine never changes in the middle of a session: use `createFormSessionSync` (or `engine: "typescript"`) on the server and reuse the snapshot on the client. The adapter is zoneless-friendly: everything it renders comes from signals.',
            es: 'El motor nunca cambia a mitad de una sesión: usa `createFormSessionSync` (o `engine: "typescript"`) en el servidor y reutiliza el snapshot en el cliente. El adaptador funciona sin zone.js: todo lo que renderiza sale de signals.',
          },
        },
      ],
    },
  ],
  related: [
    {
      id: 'formspec-daisyui',
      note: { en: 'Style it with daisyUI and ng-daisyui widgets', es: 'Dale estilo con daisyUI y widgets de ng-daisyui' },
    },
    { id: 'formspec-headless', note: { en: 'What the session does underneath', es: 'Qué hace la sesión por debajo' } },
    { id: 'formspec-lab', note: { en: 'fs-form and fs-wizard on one session', es: 'fs-form y fs-wizard sobre una sesión' } },
  ],
};

export default content;
