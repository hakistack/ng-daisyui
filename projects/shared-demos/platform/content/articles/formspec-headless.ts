import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'Everything formspec does happens in two plain TypeScript steps with no framework: **compile** a contract once into a reusable `FormPlan`, then **open a session** per form instance. A session holds the canonical data and computes the rest — computed values, rule results, requirements, presentation and validation.',
      es: 'Todo lo que hace formspec ocurre en dos pasos de TypeScript puro, sin framework: **compilar** un contrato una vez en un `FormPlan` reutilizable y luego **abrir una sesión** por cada instancia de formulario. Una sesión guarda los datos canónicos y calcula el resto: valores calculados, resultados de reglas, requisitos, presentación y validación.',
    },
  ],
  sections: [
    {
      id: 'compile',
      heading: { en: 'Compile once: compileForm', es: 'Compilar una vez: compileForm' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { compileForm, createFormSession, hasErrors } from '@hakistack/formspec';

const plan = compileForm({ schema, uiSchema });   // pure and synchronous
if (hasErrors(plan.diagnostics)) throw new Error(plan.diagnostics[0].message);

// Reuse the plan for every session of the same contract (plan.hash is a cache key).
const a = await createFormSession(plan, { data: draftA });
const b = await createFormSession(plan, { data: draftB });`,
        },
        {
          kind: 'list',
          items: [
            {
              en: '`compileForm({ schema, uiSchema?, resources?, limits?, pluginOps?, trust? })` **never throws for author errors**: cycles, unknown references, unsafe patterns or exceeded limits come back as `plan.diagnostics`. A session refuses to open a plan with errors.',
              es: '`compileForm({ schema, uiSchema?, resources?, limits?, pluginOps?, trust? })` **nunca lanza excepciones por errores del autor**: ciclos, referencias desconocidas, patrones inseguros o límites superados vuelven como `plan.diagnostics`. Una sesión se niega a abrir un plan con errores.',
            },
            {
              en: 'The plan has one template node per data location (array items use `*`: `/items/*/qty`), every **derivation** (computed value, data rule, UI rule condition, conditional requirement) with its dependencies, and their topological order.',
              es: 'El plan tiene un nodo plantilla por ubicación de datos (los items de arrays usan `*`: `/items/*/qty`), cada **derivación** (valor calculado, regla de datos, condición de regla de UI, requisito condicional) con sus dependencias, y su orden topológico.',
            },
            {
              en: 'Without a UI schema, one is generated (controls in schema order, groups for nested objects) and exposed as `plan.uiSchema`.',
              es: 'Sin UI schema se genera uno (controles en el orden del esquema, grupos para objetos anidados) y se expone como `plan.uiSchema`.',
            },
          ],
        },
      ],
    },
    {
      id: 'open',
      heading: { en: 'Open a session', es: 'Abrir una sesión' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Function', es: 'Función' },
            { en: 'Use it for', es: 'Úsala para' },
          ],
          rows: [
            [
              { en: '`createFormSession(planOrDefinition, options)`', es: '`createFormSession(planOrDefinition, options)`' },
              {
                en: 'Browsers and apps. Async because it resolves the engine once (`engine: "auto" | "typescript" | "wasm"`); `session.engine` says which one and why.',
                es: 'Navegadores y apps. Es asíncrona porque resuelve el motor una vez (`engine: "auto" | "typescript" | "wasm"`); `session.engine` dice cuál y por qué.',
              },
            ],
            [
              { en: '`createFormSessionSync(planOrDefinition, options)`', es: '`createFormSessionSync(planOrDefinition, options)`' },
              {
                en: 'SSR, Node services, tests and component field initializers. Always the TypeScript engine.',
                es: 'SSR, servicios Node, pruebas e inicializadores de campos de componentes. Siempre el motor TypeScript.',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'Options: `data` (initial data), `validator` (a `SchemaValidatorFactory`; default `cfworkerValidator`), `formats` (`{ mode: "assert", formats: ["email", "date"] }` to assert formats — they are annotations by default), `plugins`, `applyDefaults` (fill schema `default`s on open and on `insertItem`; default `true`) and `hiddenValues` (form-wide fallback policy, default `keep`).',
            es: 'Opciones: `data` (datos iniciales), `validator` (un `SchemaValidatorFactory`; por defecto `cfworkerValidator`), `formats` (`{ mode: "assert", formats: ["email", "date"] }` para validar formatos; por defecto son anotaciones), `plugins`, `applyDefaults` (rellena los `default` del esquema al abrir y en `insertItem`; por defecto `true`) y `hiddenValues` (política general de valores ocultos, por defecto `keep`).',
          },
        },
      ],
    },
    {
      id: 'read',
      heading: { en: 'Read: values and field state', es: 'Leer: valores y estado de cada campo' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `session.get('/person/name');   // frozen value (never mutate it)
session.data;                  // the whole canonical document (frozen, structurally shared)
session.field('/employer');
// { pointer, value, visible, enabled, readOnly, required, computed, dirty, touched, presented, issues }`,
        },
        {
          kind: 'p',
          text: {
            en: '`visible` / `enabled` / `readOnly` come from the UI rules of the control and of every ancestor layout: `SHOW` rules AND together, `HIDE` rules OR together, same for `ENABLE` / `DISABLE`. `required` is the parent’s static `required` **or** a conditional requirement (`if/then/else`, `dependentRequired`, `dependentSchemas`) that currently holds. Locations without a control are `presented: false`.',
            es: '`visible` / `enabled` / `readOnly` salen de las reglas de UI del control y de cada layout ancestro: las reglas `SHOW` se combinan con Y, las `HIDE` con O, igual para `ENABLE` / `DISABLE`. `required` es el `required` estático del padre **o** un requisito condicional (`if/then/else`, `dependentRequired`, `dependentSchemas`) que se cumple ahora. Las ubicaciones sin control tienen `presented: false`.',
          },
        },
      ],
    },
    {
      id: 'write',
      heading: { en: 'Write: validated and all-or-nothing', es: 'Escribir: validado y todo o nada' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `session.setValue('/person/name', 'Maria');           // → { ok, diagnostics, changed }
session.patch({ '/person/age': 30, '/plan': 'pro' });
session.transaction((tx) => {                         // one change event, one propagation
  tx.insertItem('/items');
  tx.setValue('/items/0/qty', 2);
});
session.insertItem('/items', { qty: 1 }, 0);
session.moveItem('/items', 0, 2);
session.removeItem('/items/1');
session.setValue('/locked', 'x', { force: true });    // schema readOnly / READONLY rules need force`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'Before anything changes, a write checks the pointer (syntax, forbidden segments such as `__proto__`), that the location exists in the plan, that neither it nor an ancestor is computed (**computed locations are never writable, not even with `force`**) and sanitizes the value (no functions, no cycles, finite numbers, depth and array limits). A rejected write returns `ok: false` with diagnostics and leaves the data untouched.',
              es: 'Antes de cambiar nada, una escritura comprueba el puntero (sintaxis, segmentos prohibidos como `__proto__`), que la ubicación exista en el plan, que ni ella ni un ancestro sea calculada (**las ubicaciones calculadas nunca son escribibles, ni siquiera con `force`**) y sanea el valor (sin funciones, sin ciclos, números finitos, límites de profundidad y de arrays). Una escritura rechazada devuelve `ok: false` con diagnósticos y deja los datos intactos.',
            },
            {
              en: '**Propagation** is one pass in rank order: only derivations that depend on the change run, row by row for arrays — changing `/items/2/price` recomputes `/items/2/total`, then the sum. A value that does not change emits nothing.',
              es: 'La **propagación** es una sola pasada en orden de rango: solo se ejecutan las derivaciones que dependen del cambio, fila por fila en los arrays; cambiar `/items/2/price` recalcula `/items/2/total` y luego la suma. Un valor que no cambia no emite nada.',
            },
            {
              en: 'Runtime problems in expressions (division by zero, type mismatch, missing plugin) are reported in `session.diagnostics` and yield `null` — never a plausible wrong number.',
              es: 'Los problemas en tiempo de ejecución de las expresiones (división por cero, tipos incompatibles, plugin ausente) se reportan en `session.diagnostics` y dan `null`, nunca un número equivocado pero creíble.',
            },
          ],
        },
      ],
    },
    {
      id: 'validate',
      heading: { en: 'Validation', es: 'Validación' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `const { valid, issues } = session.validate();
// issues: [{ pointer: '/phone', keyword: 'required', message, schemaPath, source }, { …, keyword: 'x-rules', ruleId }]`,
        },
        {
          kind: 'p',
          text: {
            en: 'The validator checks the canonical data against the **whole** contract, then `x-rules` add their issues. Errors are mapped to the location a user can fix (a `required` error points at the missing property, not its parent). Visibility never relaxes the contract: a hidden but required field is still required — model conditional requirements in the schema. Results are cached per data version.',
            es: 'El validador comprueba los datos canónicos contra el contrato **completo** y luego `x-rules` añade sus errores. Cada error apunta a la ubicación que el usuario puede corregir (un error `required` apunta a la propiedad que falta, no a su padre). La visibilidad nunca relaja el contrato: un campo oculto pero obligatorio sigue siendo obligatorio; modela los requisitos condicionales en el esquema. Los resultados se guardan en caché por versión de los datos.',
          },
        },
      ],
    },
    {
      id: 'hidden-values',
      heading: { en: 'Hidden values', es: 'Valores ocultos' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'options.hiddenValues', es: 'options.hiddenValues' },
            { en: 'When a control is hidden', es: 'Cuando un control está oculto' },
          ],
          rows: [
            [
              { en: '`keep` (default)', es: '`keep` (por defecto)' },
              {
                en: 'Nothing happens: the value stays in the data and in the output.',
                es: 'No pasa nada: el valor sigue en los datos y en la salida.',
              },
            ],
            [
              { en: '`clear`', es: '`clear`' },
              {
                en: 'The value is removed from the canonical data (and the removal propagates).',
                es: 'El valor se elimina de los datos canónicos (y la eliminación se propaga).',
              },
            ],
            [
              { en: '`exclude`', es: '`exclude`' },
              {
                en: 'The value is kept in the canonical data but left out of `output()`.',
                es: 'El valor se conserva en los datos canónicos pero queda fuera de `output()`.',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'The policy is set per control (inherited by everything below it in the UI schema) or form-wide with the session option `hiddenValues`.',
            es: 'La política se define por control (y la heredan todos los elementos debajo en el UI schema) o para todo el formulario con la opción de sesión `hiddenValues`.',
          },
        },
      ],
    },
    {
      id: 'output',
      heading: { en: 'Output policies', es: 'Políticas de salida' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: '`session.output(options)` builds the payload you send; it **never changes canonical data**.',
            es: '`session.output(options)` construye el payload que envías; **nunca cambia los datos canónicos**.',
          },
        },
        {
          kind: 'table',
          head: [
            { en: 'Option', es: 'Opción' },
            { en: 'Values', es: 'Valores' },
            { en: 'Meaning', es: 'Significado' },
          ],
          rows: [
            [
              { en: '`empty`', es: '`empty`' },
              { en: '`omit` (default) · `null` · `default` · `schema`', es: '`omit` (por defecto) · `null` · `default` · `schema`' },
              {
                en: 'How declared-but-missing locations appear. `null` only where the schema type allows it; `schema` builds the complete shape (`default`, else `null` if allowed, else `{}` / `[]`).',
                es: 'Cómo aparecen las ubicaciones declaradas pero vacías. `null` solo donde el tipo lo permite; `schema` construye la forma completa (`default`, si no `null` si se permite, si no `{}` / `[]`).',
              },
            ],
            [
              { en: '`hidden`', es: '`hidden`' },
              { en: '`policy` (default) · `keep` · `exclude`', es: '`policy` (por defecto) · `keep` · `exclude`' },
              {
                en: 'Apply each control’s `hiddenValues`, or override all of them.',
                es: 'Aplica el `hiddenValues` de cada control, o los sustituye todos.',
              },
            ],
            [
              { en: '`computed`', es: '`computed`' },
              { en: '`include` (default) · `exclude`', es: '`include` (por defecto) · `exclude`' },
              {
                en: 'Leave computed values out when the server recomputes them.',
                es: 'Deja fuera los valores calculados cuando el servidor los recalcula.',
              },
            ],
            [
              { en: '`additional`', es: '`additional`' },
              { en: '`keep` (default) · `drop`', es: '`keep` (por defecto) · `drop`' },
              { en: 'Drop data at locations the schema does not declare.', es: 'Elimina datos en ubicaciones que el esquema no declara.' },
            ],
          ],
        },
      ],
    },
    {
      id: 'lifecycle',
      heading: { en: 'Lifecycle: dirty, snapshots, subscriptions', es: 'Ciclo de vida: dirty, snapshots, suscripciones' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `session.dirty; session.isDirty('/name'); session.touch('/name'); session.touchAll();
session.reset();                 // back to the initial data (or reset(data) for a new baseline)

const snap = session.snapshot(); // { format: 'formspec-session/1', planHash, data, initial, touched }
localStorage.setItem('draft', JSON.stringify(snap));
session.restore(snap);           // refuses a snapshot of another contract (planHash)

const off = session.subscribe((change) => console.log(change.reason, change.changed)); // one event per transaction
off();
session.dispose();               // final: later calls throw DISPOSED`,
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'Frameworks render from two more headless pieces: `renderTree(session, { widgets })` (a semantic tree of layouts, controls with their resolved widget id, arrays and categories) and `createWalk(session, options)` (steps from a `Categorization`, per-step status, review summary). The Angular adapter is built on both.',
            es: 'Los frameworks renderizan a partir de dos piezas headless más: `renderTree(session, { widgets })` (un árbol semántico de layouts, controles con su widget resuelto, arrays y categorías) y `createWalk(session, options)` (pasos a partir de un `Categorization`, estado de cada paso, resumen de revisión). El adaptador de Angular está construido sobre ambas.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-contracts', note: { en: 'Schema, UI schema and manifest', es: 'Esquema, UI schema y manifiesto' } },
    { id: 'formspec-expressions', note: { en: 'What x-computed and rules can say', es: 'Qué pueden expresar x-computed y las reglas' } },
    { id: 'formspec-performance', note: { en: 'Measured costs of each step', es: 'Coste medido de cada paso' } },
  ],
};

export default content;
