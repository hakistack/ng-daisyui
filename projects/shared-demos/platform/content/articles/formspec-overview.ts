import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: '`@hakistack/formspec` builds forms from a **contract**: a JSON Schema 2020-12 data schema, a JSON Forms-compatible UI schema and declarative computed values and rules written as JSON. The contract is the source of truth — no code in the contract, no business logic of a particular form in your app.',
      es: '`@hakistack/formspec` construye formularios a partir de un **contrato**: un esquema de datos JSON Schema 2020-12, un UI schema compatible con JSON Forms y valores calculados y reglas declarativas escritas en JSON. El contrato es la fuente de verdad: nada de código en el contrato y nada de lógica de negocio de un formulario concreto en tu app.',
    },
    {
      en: 'The engine is **headless and framework-agnostic**: it runs in browsers, Node, workers and SSR, with one runtime dependency (`@cfworker/json-schema`, 6.6 KB gzip) and no Angular, DOM or CSS. `@hakistack/formspec-angular` is the official Angular adapter; the ng-daisyui look is an optional entry point of that adapter. Installing formspec never installs ng-daisyui.',
      es: 'El motor es **headless e independiente del framework**: corre en navegadores, Node, workers y SSR, con una sola dependencia en tiempo de ejecución (`@cfworker/json-schema`, 6,6 KB gzip) y sin Angular, DOM ni CSS. `@hakistack/formspec-angular` es el adaptador oficial para Angular; el aspecto de ng-daisyui es un entry point opcional de ese adaptador. Instalar formspec nunca instala ng-daisyui.',
    },
  ],
  sections: [
    {
      id: 'packages',
      heading: { en: 'Packages and entry points', es: 'Paquetes y entry points' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Import', es: 'Import' },
            { en: 'What it gives you', es: 'Qué te da' },
            { en: 'Depends on', es: 'Depende de' },
          ],
          rows: [
            [
              { en: '`@hakistack/formspec`', es: '`@hakistack/formspec`' },
              {
                en: 'Contracts, compiler (`compileForm`), expression engine, sessions, validation, output, render tree, wizard walk, builder core, versioning and OpenAPI.',
                es: 'Contratos, compilador (`compileForm`), motor de expresiones, sesiones, validación, salida, árbol de render, recorrido del asistente, núcleo del builder, versionado y OpenAPI.',
              },
              { en: '`@cfworker/json-schema`', es: '`@cfworker/json-schema`' },
            ],
            [
              { en: '`@hakistack/formspec-angular`', es: '`@hakistack/formspec-angular`' },
              {
                en: 'Signal bridge (`injectFormspecSession`), `<fs-form>`, `<fs-wizard>`, accessible native widgets, `provideFormspec`.',
                es: 'Puente con signals (`injectFormspecSession`), `<fs-form>`, `<fs-wizard>`, widgets nativos accesibles, `provideFormspec`.',
              },
              { en: '`@angular/core`, `@angular/common`, formspec', es: '`@angular/core`, `@angular/common`, formspec' },
            ],
            [
              { en: '`@hakistack/formspec-angular/forms`', es: '`@hakistack/formspec-angular/forms`' },
              {
                en: 'Reactive Forms bridge: `bindFormControl`, `[fsBind]`, `formspecValidator`.',
                es: 'Puente con Reactive Forms: `bindFormControl`, `[fsBind]`, `formspecValidator`.',
              },
              { en: '`@angular/forms` (optional peer)', es: '`@angular/forms` (peer opcional)' },
            ],
            [
              { en: '`@hakistack/formspec-angular/daisyui`', es: '`@hakistack/formspec-angular/daisyui`' },
              {
                en: '`provideFormspecDaisyUi()`: daisyUI classes, `hk-select` and `hk-datepicker` widgets.',
                es: '`provideFormspecDaisyUi()`: clases de daisyUI y widgets `hk-select` y `hk-datepicker`.',
              },
              { en: '`@hakistack/ng-daisyui` (optional peer)', es: '`@hakistack/ng-daisyui` (peer opcional)' },
            ],
          ],
        },
      ],
    },
    {
      id: 'install',
      heading: { en: 'Install', es: 'Instalación' },
      blocks: [
        {
          kind: 'code',
          lang: 'bash',
          code: `npm i @hakistack/formspec                                # headless engine (Node, browser, workers)
npm i @hakistack/formspec @hakistack/formspec-angular    # + Angular adapter
# optional ng-daisyui look (needs @hakistack/ng-daisyui, Tailwind CSS 4, daisyUI 5)
npm i @hakistack/ng-daisyui`,
        },
        {
          kind: 'note',
          tone: 'warning',
          text: {
            en: 'Status: **0.1.0, pre-release**. Before 1.0 a minor version may break the API (the changelog says so). The expression language, the extension keywords and the snapshot format are versioned on their own (`formspec: "1"`, `extensions: "1"`, `formspec-session/1`).',
            es: 'Estado: **0.1.0, versión previa**. Antes de la 1.0 una versión menor puede romper la API (el changelog lo indica). El lenguaje de expresiones, las palabras clave de extensión y el formato de snapshot se versionan por separado (`formspec: "1"`, `extensions: "1"`, `formspec-session/1`).',
          },
        },
      ],
    },
    {
      id: 'quick-start',
      heading: { en: 'Quick start: headless', es: 'Inicio rápido: headless' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { createFormSession } from '@hakistack/formspec';

const schema = {
  type: 'object',
  required: ['customer'],
  properties: {
    customer: { type: 'string', minLength: 2 },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          qty: { type: 'number', minimum: 0, default: 1 },
          price: { type: 'number' },
          total: { type: 'number', 'x-computed': { round: [{ mul: [{ ref: '1/qty' }, { ref: '1/price' }] }, 2] } },
        },
      },
    },
    subtotal: { type: 'number', 'x-computed': { sum: { path: '/items/*/total' } } },
  },
};

const session = await createFormSession({ schema }, { data: { items: [{ qty: 2, price: 9.99 }] } });

session.get('/subtotal');              // 19.98
session.setValue('/items/0/qty', 3);   // recomputes /items/0/total, then /subtotal
session.setValue('/subtotal', 0);      // { ok: false, diagnostics: [{ code: 'COMPUTED_FIELD', … }] }
session.validate();                    // { valid: false, issues: [{ pointer: '/customer', keyword: 'required', … }] }
session.setValue('/customer', 'Acme');
session.output();                      // { customer: 'Acme', items: [{ qty: 3, price: 9.99, total: 29.97 }], subtotal: 29.97 }`,
        },
      ],
    },
    {
      id: 'quick-start-angular',
      heading: { en: 'Quick start: Angular', es: 'Inicio rápido: Angular' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          title: 'contact.component.ts',
          code: `import { ChangeDetectionStrategy, Component } from '@angular/core';
import { createFormSessionSync } from '@hakistack/formspec';
import { FsFormComponent, injectFormspecSession, type FormspecSubmitEvent } from '@hakistack/formspec-angular';
import { CONTACT_SCHEMA, CONTACT_UI } from './contact.contract';

@Component({
  selector: 'app-contact',
  imports: [FsFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: \`
    <fs-form [ref]="form" (submitted)="send($event)">
      <button type="submit">Send</button>
    </fs-form>
  \`,
})
export class ContactComponent {
  protected readonly form = injectFormspecSession(
    createFormSessionSync({ schema: CONTACT_SCHEMA, uiSchema: CONTACT_UI }),
    { disposeSession: true },
  );

  protected send(event: FormspecSubmitEvent): void {
    if (event.valid) console.log(event.data); // session.output(): hidden-value policies applied
  }
}`,
        },
        {
          kind: 'p',
          text: {
            en: 'Without any provider the renderer outputs semantic, unstyled, accessible markup. Add `provideFormspecDaisyUi()` for the ng-daisyui look ([ng-daisyui look](/formspec/daisyui)), or `provideFormspec({ classes, widgets, labels })` for your own ([Angular adapter](/formspec/angular)).',
            es: 'Sin ningún provider, el renderer genera marcado semántico, sin estilos y accesible. Añade `provideFormspecDaisyUi()` para el aspecto de ng-daisyui ([Aspecto de ng-daisyui](/formspec/daisyui)), o `provideFormspec({ classes, widgets, labels })` para el tuyo ([Adaptador de Angular](/formspec/angular)).',
          },
        },
      ],
    },
    {
      id: 'layers',
      heading: { en: 'How it is built', es: 'Cómo está construido' },
      blocks: [
        {
          kind: 'flow',
          steps: [
            {
              label: { en: 'Contract (JSON)', es: 'Contrato (JSON)' },
              detail: {
                en: 'data schema · UI schema · manifest — versionable, diffable',
                es: 'esquema de datos · UI schema · manifiesto — versionable, comparable',
              },
            },
            {
              label: { en: 'compileForm (pure, sync)', es: 'compileForm (pura, síncrona)' },
              detail: {
                en: '`FormPlan`: template nodes, derivations, dependency DAG; once per contract, cache it',
                es: '`FormPlan`: nodos plantilla, derivaciones, DAG de dependencias; una vez por contrato, guárdalo en caché',
              },
            },
            {
              label: { en: 'Session (headless)', es: 'Sesión (headless)' },
              detail: {
                en: 'canonical data · derived state · validation — one per form instance',
                es: 'datos canónicos · estado derivado · validación — una por instancia de formulario',
              },
            },
            {
              label: { en: 'Render tree & walk', es: 'Árbol de render y recorrido' },
              detail: {
                en: '`renderTree`, `createWalk`: what to show, framework-free',
                es: '`renderTree`, `createWalk`: qué mostrar, sin framework',
              },
            },
            {
              label: { en: 'Adapters', es: 'Adaptadores' },
              detail: {
                en: 'Angular signals, `<fs-form>`, `<fs-wizard>`, optional ng-daisyui widgets',
                es: 'signals de Angular, `<fs-form>`, `<fs-wizard>`, widgets opcionales de ng-daisyui',
              },
            },
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'The session owns the canonical data; everything else is a projection. Adapters subscribe and read, and they write only through the session (`setValue`, `patch`, `transaction`, item operations) — one source of truth, no emission loops.',
            es: 'La sesión es dueña de los datos canónicos; todo lo demás es una proyección. Los adaptadores se suscriben y leen, y solo escriben a través de la sesión (`setValue`, `patch`, `transaction`, operaciones de items): una sola fuente de verdad, sin bucles de emisión.',
          },
        },
      ],
    },
    {
      id: 'when',
      heading: { en: 'formspec or hk-dynamic-form?', es: '¿formspec o hk-dynamic-form?' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: '**formspec** when the form is data: published by a server, stored and versioned, shared with a backend that must validate the same rules, or large (nesting, arrays, hundreds of fields, computed totals and scores).',
              es: '**formspec** cuando el formulario es un dato: lo publica un servidor, se guarda y se versiona, se comparte con un backend que debe validar las mismas reglas, o es grande (anidación, arrays, cientos de campos, totales y puntuaciones calculados).',
            },
            {
              en: '**hk-dynamic-form** (`createForm`, `field.*`) when the form lives in your Angular code and functions, signals or custom validators in the configuration are an advantage. It is unchanged by formspec ([coming from hk-dynamic-form](/formspec/migration)).',
              es: '**hk-dynamic-form** (`createForm`, `field.*`) cuando el formulario vive en tu código Angular y tener funciones, signals o validadores propios en la configuración es una ventaja. formspec no lo cambia ([si vienes de hk-dynamic-form](/formspec/migration)).',
            },
          ],
        },
        {
          kind: 'note',
          tone: 'tip',
          text: {
            en: 'See it running: the [Formspec Lab](/formspec/lab) opens the four example contracts with the form and wizard views and an inspector for every internal piece.',
            es: 'Míralo funcionando: el [Laboratorio de formspec](/formspec/lab) abre los cuatro contratos de ejemplo con las vistas de formulario y asistente y un inspector de cada pieza interna.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-headless', note: { en: 'Sessions, writes, validation and output', es: 'Sesiones, escrituras, validación y salida' } },
    { id: 'formspec-contracts', note: { en: 'What a contract may contain', es: 'Qué puede contener un contrato' } },
    { id: 'formspec-angular', note: { en: 'Render a session in Angular', es: 'Renderiza una sesión en Angular' } },
    { id: 'formspec-lab', note: { en: 'Live example contracts', es: 'Contratos de ejemplo en vivo' } },
  ],
};

export default content;
