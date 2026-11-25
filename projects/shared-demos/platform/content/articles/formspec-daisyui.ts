import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: '`@hakistack/formspec-angular/daisyui` gives the formspec renderer the ng-daisyui look in one provider: daisyUI 5 classes on every semantic element, `hk-select` for option lists and `hk-datepicker` for dates. Everything else stays the accessible native widget set.',
      es: '`@hakistack/formspec-angular/daisyui` le da al renderer de formspec el aspecto de ng-daisyui con un solo provider: clases de daisyUI 5 en cada elemento semántico, `hk-select` para las listas de opciones y `hk-datepicker` para las fechas. Todo lo demás sigue siendo el conjunto de widgets nativos accesibles.',
    },
    {
      en: 'It is optional on purpose: `@hakistack/ng-daisyui` is an optional peer of the adapter, so apps that do not use it never install it.',
      es: 'Es opcional a propósito: `@hakistack/ng-daisyui` es un peer opcional del adaptador, así que las apps que no lo usan nunca lo instalan.',
    },
  ],
  sections: [
    {
      id: 'setup',
      heading: { en: 'Setup', es: 'Configuración' },
      blocks: [
        {
          kind: 'code',
          lang: 'bash',
          code: 'npm i @hakistack/formspec @hakistack/formspec-angular @hakistack/ng-daisyui',
        },
        {
          kind: 'code',
          lang: 'ts',
          title: 'app.config.ts',
          code: `import { provideFormspecDaisyUi } from '@hakistack/formspec-angular/daisyui';

export const appConfig: ApplicationConfig = {
  providers: [provideFormspecDaisyUi()],
};`,
        },
        {
          kind: 'code',
          lang: 'ts',
          title: 'Only on a lazy route (what the docs lab does)',
          code: `import { provideFormspecDaisyUi } from '@hakistack/formspec-angular/daisyui';

export const FORM_ROUTES: Routes = [
  {
    path: '',
    providers: [provideFormspecDaisyUi()],
    loadComponent: () => import('./form-page.component').then((m) => m.FormPageComponent),
  },
];`,
        },
        {
          kind: 'p',
          text: {
            en: 'It returns environment providers: register it in `app.config.ts`, or on a lazy route as above, so formspec loads with that page only (a route’s configuration starts from its parent’s). Call `provideFormspec({ … })` after it to override labels, classes or widgets: later features win.',
            es: 'Devuelve providers de entorno: regístralo en `app.config.ts`, o en una ruta diferida como arriba, para que formspec cargue solo con esa página (la configuración de una ruta parte de la de su padre). Llama a `provideFormspec({ … })` después para cambiar textos, clases o widgets: las características posteriores ganan.',
          },
        },
      ],
    },
    {
      id: 'tailwind',
      heading: { en: 'Tailwind: add an @source', es: 'Tailwind: añade un @source' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Tailwind v4 does not scan `node_modules`. The ng-daisyui stylesheet brings its own `@source` for `hk-select` and `hk-datepicker`, but the renderer classes live in TypeScript (`DAISYUI_CLASSES`) inside `@hakistack/formspec-angular`. Without an `@source` line for that package (path relative to your stylesheet) the renderer appears unstyled.',
            es: 'Tailwind v4 no analiza `node_modules`. La hoja de estilos de ng-daisyui trae su propio `@source` para `hk-select` y `hk-datepicker`, pero las clases del renderer viven en TypeScript (`DAISYUI_CLASSES`) dentro de `@hakistack/formspec-angular`. Sin una línea `@source` para ese paquete (ruta relativa a tu hoja de estilos), el renderer aparece sin estilos.',
          },
        },
        {
          kind: 'code',
          lang: 'css',
          title: 'src/styles.css',
          code: `@import "tailwindcss";
@plugin "daisyui";
@import "@hakistack/ng-daisyui";                        /* its own @source covers the ng-daisyui widgets */
@source "../node_modules/@hakistack/formspec-angular";  /* the classes of DAISYUI_CLASSES */`,
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'The classes are daisyUI 5 spellings (`fieldset`, `fieldset-legend`, `tabs-border`, `steps`, …). Under daisyUI 4 use `provideFormspec({ classes })` with your own map instead.',
            es: 'Las clases usan la sintaxis de daisyUI 5 (`fieldset`, `fieldset-legend`, `tabs-border`, `steps`, …). Con daisyUI 4 usa `provideFormspec({ classes })` con tu propio mapa.',
          },
        },
      ],
    },
    {
      id: 'what-changes',
      heading: { en: 'What you get', es: 'Qué obtienes' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Element', es: 'Elemento' },
            { en: 'Rendered as', es: 'Se renderiza como' },
          ],
          rows: [
            [
              { en: 'Groups, sections', es: 'Grupos, secciones' },
              {
                en: 'daisyUI `fieldset` with `fieldset-legend`, `rounded-box` borders',
                es: '`fieldset` de daisyUI con `fieldset-legend`, bordes `rounded-box`',
              },
            ],
            [
              { en: 'Categorization (tabs)', es: 'Categorization (pestañas)' },
              { en: '`tabs tabs-border`', es: '`tabs tabs-border`' },
            ],
            [
              {
                en: 'Text, number, textarea, range, checkbox, toggle, radio',
                es: 'Texto, número, textarea, range, checkbox, toggle, radio',
              },
              {
                en: 'native controls with `input`, `textarea`, `range`, `checkbox`, `toggle`, `radio` classes',
                es: 'controles nativos con las clases `input`, `textarea`, `range`, `checkbox`, `toggle`, `radio`',
              },
            ],
            [
              { en: '`select`, `multiselect`', es: '`select`, `multiselect`' },
              {
                en: '`<hk-select>` — search turns on for lists longer than 8; clearable when not required',
                es: '`<hk-select>`: la búsqueda se activa con listas de más de 8; se puede limpiar si no es obligatorio',
              },
            ],
            [
              { en: '`date`, `datetime`', es: '`date`, `datetime`' },
              {
                en: '`<hk-datepicker>` — stores RFC 3339 strings (`YYYY-MM-DD` or an ISO instant)',
                es: '`<hk-datepicker>`: guarda cadenas RFC 3339 (`YYYY-MM-DD` o un instante ISO)',
              },
            ],
            [
              { en: 'Wizard steps, buttons, errors', es: 'Pasos del asistente, botones, errores' },
              {
                en: '`steps` / `step-primary`, `btn btn-sm` / `btn-primary`, `text-error`',
                es: '`steps` / `step-primary`, `btn btn-sm` / `btn-primary`, `text-error`',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'All colors are daisyUI semantic tokens, so the active theme decides them. The widgets are exported (`FsDaisySelectComponent`, `FsDaisyDateComponent`) together with `DAISYUI_CLASSES`, if you want to compose your own provider from them.',
            es: 'Todos los colores son tokens semánticos de daisyUI, así que el tema activo los decide. Los widgets se exportan (`FsDaisySelectComponent`, `FsDaisyDateComponent`) junto con `DAISYUI_CLASSES`, por si quieres componer tu propio provider con ellos.',
          },
        },
        {
          kind: 'note',
          tone: 'tip',
          text: {
            en: 'The [Formspec Lab](/formspec/lab) runs with `provideFormspecDaisyUi()` — switch the docs theme to see the forms follow it.',
            es: 'El [Laboratorio de formspec](/formspec/lab) funciona con `provideFormspecDaisyUi()`: cambia el tema de la documentación para ver cómo lo siguen los formularios.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-angular', note: { en: 'The adapter underneath', es: 'El adaptador por debajo' } },
    {
      id: 'installation',
      note: { en: 'Install ng-daisyui with Tailwind 4 and daisyUI 5', es: 'Instala ng-daisyui con Tailwind 4 y daisyUI 5' },
    },
    { id: 'select', note: { en: 'The hk-select component', es: 'El componente hk-select' } },
  ],
};

export default content;
