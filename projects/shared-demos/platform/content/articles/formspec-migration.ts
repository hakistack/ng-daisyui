import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: '`hk-dynamic-form` and its API (`createForm`, `field.*`, `step`, `FormController`, …) are **unchanged** by formspec. Nothing in ng-daisyui imports formspec and formspec imports nothing from ng-daisyui, so you can adopt formspec one form at a time.',
      es: '`hk-dynamic-form` y su API (`createForm`, `field.*`, `step`, `FormController`, …) **no cambian** con formspec. Nada en ng-daisyui importa formspec y formspec no importa nada de ng-daisyui, así que puedes adoptar formspec formulario a formulario.',
    },
  ],
  sections: [
    {
      id: 'strategy',
      heading: { en: 'Strategy', es: 'Estrategia' },
      blocks: [
        {
          kind: 'list',
          ordered: true,
          items: [
            {
              en: '**Coexist (now).** New forms that need nesting, arrays, computed values or server-published contracts use formspec; existing forms keep working.',
              es: '**Convivir (ahora).** Los formularios nuevos que necesitan anidación, arrays, valores calculados o contratos publicados por un servidor usan formspec; los existentes siguen funcionando.',
            },
            {
              en: '**Bridge (planned).** A converter `fromDynamicFormConfig(config) → { schema, uiSchema, diagnostics }` for the serializable subset, listing everything it cannot convert. It does not exist yet — convert by hand with the table below.',
              es: '**Puente (previsto).** Un conversor `fromDynamicFormConfig(config) → { schema, uiSchema, diagnostics }` para el subconjunto serializable, que liste todo lo que no pueda convertir. Todavía no existe: convierte a mano con la tabla de abajo.',
            },
            {
              en: '**Converge (later, opt-in).** `hk-dynamic-form` may delegate condition evaluation to a formspec session behind its existing API, with its current specs as the parity guard.',
              es: '**Converger (más adelante, opcional).** `hk-dynamic-form` podría delegar la evaluación de condiciones en una sesión de formspec detrás de su API actual, con sus specs actuales como garantía de paridad.',
            },
          ],
        },
      ],
    },
    {
      id: 'mapping',
      heading: { en: 'Mapping', es: 'Correspondencias' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'hk-dynamic-form', es: 'hk-dynamic-form' },
            { en: 'formspec', es: 'formspec' },
          ],
          rows: [
            [
              { en: "`field.text('name', 'Name', { required, minLength })`", es: "`field.text('name', 'Name', { required, minLength })`" },
              {
                en: "`properties.name: { type: 'string', title: 'Name', minLength }` + `required: ['name']`",
                es: "`properties.name: { type: 'string', title: 'Name', minLength }` + `required: ['name']`",
              },
            ],
            [
              { en: '`email` / `url` / `date` / `time` / `datetime-local`', es: '`email` / `url` / `date` / `time` / `datetime-local`' },
              {
                en: "`type: 'string'` + `format` (assert with `formats: { mode: 'assert' }`)",
                es: "`type: 'string'` + `format` (valídalo con `formats: { mode: 'assert' }`)",
              },
            ],
            [
              { en: '`number`, `range`', es: '`number`, `range`' },
              { en: "`type: 'number'`, `options.widget: 'range'`", es: "`type: 'number'`, `options.widget: 'range'`" },
            ],
            [
              {
                en: '`select` / `radio` / `multiselect` with static `choices`',
                es: '`select` / `radio` / `multiselect` con `choices` estáticas',
              },
              {
                en: "`enum` (or `oneOf` of `const` + `title`), `options.widget`; multiselect = `type: 'array'`, `items.enum`, `uniqueItems`",
                es: "`enum` (o `oneOf` de `const` + `title`), `options.widget`; multiselect = `type: 'array'`, `items.enum`, `uniqueItems`",
              },
            ],
            [
              { en: '`checkbox` / `toggle`', es: '`checkbox` / `toggle`' },
              { en: "`type: 'boolean'`, `options.widget: 'toggle'`", es: "`type: 'boolean'`, `options.widget: 'toggle'`" },
            ],
            [
              { en: '`textarea`, `password`, `tel`, `color`', es: '`textarea`, `password`, `tel`, `color`' },
              { en: "`type: 'string'` + `options.widget`", es: "`type: 'string'` + `options.widget`" },
            ],
            [
              { en: '`editor`, `file`', es: '`editor`, `file`' },
              {
                en: "`type: 'string'` + a custom widget you register (`file` needs an upload adapter)",
                es: "`type: 'string'` + un widget propio que registras (`file` necesita un adaptador de subida)",
              },
            ],
            [
              { en: '`hidden`', es: '`hidden`' },
              {
                en: 'Not in the UI schema (the value stays in the data).',
                es: 'No aparece en el UI schema (el valor sigue en los datos).',
              },
            ],
            [
              {
                en: '`showWhen: [field, value]` / `hideWhen` / `disabledWhen`',
                es: '`showWhen: [field, value]` / `hideWhen` / `disabledWhen`',
              },
              {
                en: "`rule: { effect: 'SHOW' | 'HIDE' | 'DISABLE', condition: { expr: { compare: [{ ref: '/field' }, '==', value] } } }`",
                es: "`rule: { effect: 'SHOW' | 'HIDE' | 'DISABLE', condition: { expr: { compare: [{ ref: '/field' }, '==', value] } } }`",
              },
            ],
            [
              { en: '`requiredWhen`', es: '`requiredWhen`' },
              {
                en: '**In the data contract**: `if/then` with `required` (server and client agree).',
                es: '**En el contrato de datos**: `if/then` con `required` (servidor y cliente coinciden).',
              },
            ],
            [
              {
                en: 'operators `equals not-equals contains greater-than less-than in not-in`',
                es: 'operadores `equals not-equals contains greater-than less-than in not-in`',
              },
              {
                en: '`compare` with `==` `!=` `contains` `>` `<` `in` `notIn` (identical type-mismatch semantics, pinned by the corpus)',
                es: '`compare` con `==` `!=` `contains` `>` `<` `in` `notIn` (misma semántica ante tipos incompatibles, fijada por el corpus)',
              },
            ],
            [
              { en: 'several conditions (AND)', es: 'varias condiciones (Y)' },
              {
                en: "`{ type: 'AND', conditions }` or `{ all: [...] }` — OR is now possible too",
                es: "`{ type: 'AND', conditions }` o `{ all: [...] }`; ahora también es posible O",
              },
            ],
            [
              { en: "`operator: 'function'`, Signal or function shorthands", es: "`operator: 'function'`, atajos con Signal o funciones" },
              {
                en: 'Not convertible: contracts carry no code. Use an expression or a registered [plugin](/formspec/plugins) operation.',
                es: 'No convertible: los contratos no llevan código. Usa una expresión o una operación de [plugin](/formspec/plugins) registrada.',
              },
            ],
            [
              { en: 'hidden ⇒ disabled ⇒ excluded from `form.value`', es: 'oculto ⇒ deshabilitado ⇒ excluido de `form.value`' },
              {
                en: "`options.hiddenValues: 'exclude'` (kept in data, left out of `output()`). Validation still applies: model conditional requirements in the schema.",
                es: "`options.hiddenValues: 'exclude'` (se conserva en los datos, queda fuera de `output()`). La validación sigue aplicando: modela los requisitos condicionales en el esquema.",
              },
            ],
            [
              { en: '`validate(values) → { field: message }`', es: '`validate(values) → { field: message }`' },
              {
                en: '`x-rules` assertions (declarative, also run by servers)',
                es: 'aserciones `x-rules` (declarativas, también las ejecutan los servidores)',
              },
            ],
            [
              { en: '`customValidators: ValidatorFn[]`, `RegExp` patterns', es: '`customValidators: ValidatorFn[]`, patrones `RegExp`' },
              {
                en: '`pattern` (a string, `u` flag) or a plugin; functions are not contract data',
                es: '`pattern` (una cadena, bandera `u`) o un plugin; las funciones no son datos de contrato',
              },
            ],
            [
              { en: 'steps (`step.create`)', es: 'pasos (`step.create`)' },
              {
                en: "`Categorization` + `Category`, `options.variant: 'stepper'`, rendered by `<fs-wizard>`",
                es: "`Categorization` + `Category`, `options.variant: 'stepper'`, renderizado por `<fs-wizard>`",
              },
            ],
            [
              { en: '`layout: grid`, `colSpan`, `width`', es: '`layout: grid`, `colSpan`, `width`' },
              { en: '`HorizontalLayout` and adapter classes', es: '`HorizontalLayout` y clases del adaptador' },
            ],
            [
              { en: '`autoSave`', es: '`autoSave`' },
              {
                en: '`session.snapshot()` / `restore()` + your storage (or a contract registry)',
                es: '`session.snapshot()` / `restore()` + tu almacenamiento (o un registro de contratos)',
              },
            ],
            [
              { en: '`optionsFrom` with `loadFn`', es: '`optionsFrom` con `loadFn`' },
              {
                en: 'Not part of the contract: provide options from the app (e.g. a custom select widget).',
                es: 'No forma parte del contrato: aporta las opciones desde la app (p. ej. un widget select propio).',
              },
            ],
          ],
        },
      ],
    },
    {
      id: 'example',
      heading: { en: 'A form, before and after', es: 'Un formulario, antes y después' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          title: 'hk-dynamic-form',
          code: `const form = createForm({
  fields: [
    field.text('name', 'Name', { required: true, minLength: 2 }),
    field.select('contact', 'Preferred contact', { choices: ['email', 'phone'] }),
    field.text('phone', 'Phone', { showWhen: ['contact', 'phone'], requiredWhen: ['contact', 'phone'] }),
  ],
  onSubmit: (data) => save(data),
});`,
        },
        {
          kind: 'code',
          lang: 'json',
          title: 'formspec contract',
          code: `{
  "schema": {
    "type": "object",
    "required": ["name"],
    "properties": {
      "name": { "type": "string", "title": "Name", "minLength": 2 },
      "contact": { "type": "string", "title": "Preferred contact", "enum": ["email", "phone"] },
      "phone": { "type": "string", "title": "Phone" }
    },
    "if": { "properties": { "contact": { "const": "phone" } }, "required": ["contact"] },
    "then": { "required": ["phone"] }
  },
  "uiSchema": {
    "type": "VerticalLayout",
    "elements": [
      { "type": "Control", "scope": "#/properties/name" },
      { "type": "Control", "scope": "#/properties/contact" },
      {
        "type": "Control",
        "scope": "#/properties/phone",
        "rule": { "effect": "SHOW", "condition": { "scope": "#/properties/contact", "schema": { "const": "phone" } } },
        "options": { "hiddenValues": "exclude" }
      }
    ]
  }
}`,
        },
        {
          kind: 'p',
          text: {
            en: 'Render it with `<fs-form [ref]="form" (submitted)="save($event.data)">` and your own submit button ([Angular adapter](/formspec/angular)). The same contract now also validates on your server.',
            es: 'Renderízalo con `<fs-form [ref]="form" (submitted)="save($event.data)">` y tu propio botón de envío ([Adaptador de Angular](/formspec/angular)). Ahora el mismo contrato también valida en tu servidor.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'forms', note: { en: 'hk-dynamic-form reference', es: 'Referencia de hk-dynamic-form' } },
    { id: 'formspec-contracts', note: { en: 'The contract vocabulary', es: 'El vocabulario de contratos' } },
    { id: 'formspec-overview', note: { en: 'When to choose which', es: 'Cuándo elegir cada uno' } },
  ],
};

export default content;
