import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'A visual form builder edits contracts; it is not a separate form technology. `@hakistack/formspec` ships the **framework-agnostic builder core**: an immutable document (`schema` + `uiSchema` + manifest metadata), typed commands, undo/redo history, reference-safe renames and deletes, a default palette and live compile diagnostics. Its live preview is simply a formspec session on the compiled plan.',
      es: 'Un builder visual de formularios edita contratos; no es otra tecnología de formularios. `@hakistack/formspec` incluye el **núcleo del builder, independiente del framework**: un documento inmutable (`schema` + `uiSchema` + metadatos del manifiesto), comandos tipados, historial de deshacer/rehacer, renombrados y borrados que respetan las referencias, una paleta por defecto y diagnósticos de compilación en vivo. Su vista previa es simplemente una sesión de formspec sobre el plan compilado.',
    },
    {
      en: 'For Angular, `<fs-builder>` from `@hakistack/formspec-angular/builder` is a complete UI on this core: a palette (click or drag), a canvas with drag & drop and keyboard reordering, an inspector (key, title, type, required, constraints, a visual expression editor for computed values and rule conditions — `<fs-expression-editor>`, JSON stays available — widget, label, help, a visual rule editor and “used by”), code mode on the same document, a live form and wizard preview that keeps its simulated data across edits, and undo/redo. Bind `[document]` and listen to `(changed)`, `(exported)` and `(published)`. The core below is what it — or your own UI — is built on.',
      es: 'Para Angular, `<fs-builder>` de `@hakistack/formspec-angular/builder` es una interfaz completa sobre este núcleo: paleta (clic o arrastrar), lienzo con arrastrar y soltar y reordenación con teclado, inspector (clave, título, tipo, obligatorio, restricciones, un editor visual de expresiones para valores calculados y condiciones de reglas —`<fs-expression-editor>`, con el JSON disponible—, widget, etiqueta, ayuda, un editor visual de reglas y “usado por”), modo código sobre el mismo documento, vista previa en vivo como formulario y como asistente que conserva los datos simulados entre ediciones, y deshacer/rehacer. Enlaza `[document]` y escucha `(changed)`, `(exported)` y `(published)`. El núcleo que se describe abajo es la base de esa interfaz o de la tuya.',
    },
  ],
  sections: [
    {
      id: 'create',
      heading: { en: 'createBuilder', es: 'createBuilder' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { createBuilder, createFormSessionSync } from '@hakistack/formspec';

const builder = createBuilder({ schema: { type: 'object', properties: {} } }, { historyLimit: 200 });
const root = builder.doc.uiSchema.id!;   // every UI element gets a stable id (ensureIds)

builder.execute(
  [
    { type: 'addField', parent: '', key: 'qty', schema: { type: 'number', title: 'Quantity' }, required: true, ui: { container: root } },
    { type: 'addField', parent: '', key: 'price', schema: { type: 'number', title: 'Price' }, ui: { container: root } },
    { type: 'addField', parent: '', key: 'total', schema: { type: 'number', title: 'Total' }, ui: { container: root } },
    { type: 'setComputed', pointer: '/total', expr: { mul: [{ ref: '/qty' }, { ref: '/price' }] } },
  ],
  'Add order lines',                       // one undo step: nothing is applied if any command errors
);

builder.diagnostics;                       // compile diagnostics of the current document
const preview = createFormSessionSync(builder.plan);   // the preview is a normal session
builder.undo(); builder.redo(); builder.history;      // { past: ['Add order lines'], future: [] }`,
        },
        {
          kind: 'table',
          head: [
            { en: 'Member', es: 'Miembro' },
            { en: 'What it does', es: 'Qué hace' },
          ],
          rows: [
            [
              { en: '`doc`, `plan`, `diagnostics`', es: '`doc`, `plan`, `diagnostics`' },
              {
                en: 'The current deep-frozen document (a new object after every change), its plan (compiled lazily, cached per document) and its compile diagnostics.',
                es: 'El documento actual congelado en profundidad (un objeto nuevo tras cada cambio), su plan (compilado bajo demanda, en caché por documento) y sus diagnósticos de compilación.',
              },
            ],
            [
              { en: '`execute(cmd | cmds, label?)`', es: '`execute(cmd | cmds, label?)`' },
              {
                en: 'Applies one command or several as one transaction. Author errors come back as diagnostics (`ok: false`), never as exceptions.',
                es: 'Aplica un comando o varios como una transacción. Los errores del autor vuelven como diagnósticos (`ok: false`), nunca como excepciones.',
              },
            ],
            [
              { en: '`undo()`, `redo()`, `canUndo`, `canRedo`, `history`', es: '`undo()`, `redo()`, `canUndo`, `canRedo`, `history`' },
              { en: 'History of inverse patches with labels for menus.', es: 'Historial de parches inversos con etiquetas para menús.' },
            ],
            [
              { en: '`replace(doc)`, `importText(text)`, `serialize()`', es: '`replace(doc)`, `importText(text)`, `serialize()`' },
              {
                en: 'Code mode / import: `importText` replaces the document only when it has no shape or compile error; otherwise the last valid document stays. `serialize` uses canonical key order for clean diffs.',
                es: 'Modo código / importación: `importText` sustituye el documento solo si no tiene errores de forma ni de compilación; si no, se queda el último documento válido. `serialize` usa un orden de claves canónico para diffs limpios.',
              },
            ],
            [
              { en: '`dependentsOf(pointer)`', es: '`dependentsOf(pointer)`' },
              {
                en: 'Every place referring to a location or below it (expressions, rule scopes, conditions, `required`, selectors) — show it before a delete.',
                es: 'Cada lugar que se refiere a una ubicación o a algo debajo (expresiones, scopes de reglas, condiciones, `required`, selectores): muéstralo antes de un borrado.',
              },
            ],
            [
              { en: '`subscribe(listener)`', es: '`subscribe(listener)`' },
              {
                en: 'Events `execute`, `undo`, `redo`, `replace` with the new document.',
                es: 'Eventos `execute`, `undo`, `redo`, `replace` con el documento nuevo.',
              },
            ],
          ],
        },
      ],
    },
    {
      id: 'commands',
      heading: { en: 'Commands', es: 'Comandos' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Command', es: 'Comando' },
            { en: 'Effect', es: 'Efecto' },
          ],
          rows: [
            [
              { en: '`addField`', es: '`addField`' },
              {
                en: 'Adds property `key` under `parent` (`""` = root, `/list/*` = array item objects), optionally required and with a UI element in a container.',
                es: 'Añade la propiedad `key` bajo `parent` (`""` = raíz, `/list/*` = objetos de los items de un array), opcionalmente obligatoria y con un elemento de UI en un contenedor.',
              },
            ],
            [
              { en: '`removeField`', es: '`removeField`' },
              {
                en: '`mode: "refuse"` (default) fails listing every other reference; `"cascade"` also removes conditional requirements and reports what now dangles. Its controls and `required` entries always go with it.',
                es: '`mode: "refuse"` (por defecto) falla y lista cada referencia restante; `"cascade"` también elimina requisitos condicionales e informa de lo que queda colgando. Sus controles y entradas de `required` siempre se van con él.',
              },
            ],
            [
              { en: '`renameField`', es: '`renameField`' },
              {
                en: 'Renames in place and rewrites every reference (refs, selector paths, rule scopes, `required`).',
                es: 'Renombra en su sitio y reescribe cada referencia (refs, rutas de selectores, scopes de reglas, `required`).',
              },
            ],
            [
              {
                en: '`moveField`, `setKeyword`, `setRequired`, `setComputed`',
                es: '`moveField`, `setKeyword`, `setRequired`, `setComputed`',
              },
              {
                en: 'Schema order, any keyword, requirement, `x-computed` expression.',
                es: 'Orden en el esquema, cualquier palabra clave, obligatoriedad, expresión `x-computed`.',
              },
            ],
            [
              {
                en: '`addUiElement`, `removeUiElement`, `moveUiElement`, `setUiProperty`, `setRule`, `wrapInGroup`, `addCategory`',
                es: '`addUiElement`, `removeUiElement`, `moveUiElement`, `setUiProperty`, `setRule`, `wrapInGroup`, `addCategory`',
              },
              {
                en: 'UI schema editing by element id; drops are validated (a control only where its scope resolves, a `Category` only inside a `Categorization`).',
                es: 'Edición del UI schema por id de elemento; se validan los movimientos (un control solo donde su scope se resuelve, un `Category` solo dentro de un `Categorization`).',
              },
            ],
            [
              { en: '`setManifest`, `patch`', es: '`setManifest`, `patch`' },
              {
                en: 'Manifest metadata; low-level document patch (what history stores).',
                es: 'Metadatos del manifiesto; parche de bajo nivel del documento (lo que guarda el historial).',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'The same functions work without a builder: `applyCommand(doc, cmd)` / `applyCommands(doc, cmds)` are pure and return `{ doc, inverse, diagnostics }`; `describeCommand(cmd)` gives the history label ("Add field email"); `findReferences(doc, pointer)` works on the JSON, so it finds references even in a document with compile errors.',
            es: 'Las mismas funciones sirven sin builder: `applyCommand(doc, cmd)` / `applyCommands(doc, cmds)` son puras y devuelven `{ doc, inverse, diagnostics }`; `describeCommand(cmd)` da la etiqueta del historial ("Add field email"); `findReferences(doc, pointer)` trabaja sobre el JSON, así que encuentra referencias incluso en un documento con errores de compilación.',
          },
        },
      ],
    },
    {
      id: 'palette',
      heading: { en: 'Palette', es: 'Paleta' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { DEFAULT_PALETTE, paletteItem } from '@hakistack/formspec';

const email = paletteItem('email')!.create('contactEmail');
// { schema: { type: 'string', format: 'email', title: 'Contact email' }, ui: { type: 'Control', scope: '#/properties/contactEmail' } }
builder.execute({ type: 'addField', parent: '', key: 'contactEmail', schema: email.schema!, ui: { container: root, element: email.ui } });`,
        },
        {
          kind: 'p',
          text: {
            en: '`DEFAULT_PALETTE` is plain data with pure factories: fields (`text`, `textarea`, `number`, `integer`, `email`, `date`, `boolean`, `toggle`, `select`, `radio`, `multiselect`), advanced items (`object`, `array` as a repeating section) and layouts (`group`, `row`, `label`, `categorization`, `category`). Icons are semantic names an adapter maps to its icon set. Copy and extend it for your own palette.',
            es: '`DEFAULT_PALETTE` son datos simples con factorías puras: campos (`text`, `textarea`, `number`, `integer`, `email`, `date`, `boolean`, `toggle`, `select`, `radio`, `multiselect`), elementos avanzados (`object`, `array` como sección repetible) y layouts (`group`, `row`, `label`, `categorization`, `category`). Los iconos son nombres semánticos que un adaptador traduce a su set de iconos. Cópiala y amplíala para tu propia paleta.',
          },
        },
      ],
    },
    {
      id: 'documents',
      heading: { en: 'Documents', es: 'Documentos' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: '`createDocument(input)` / `normalizeDocument(input)` validate strict JSON (no functions), require an object schema, give every UI element an id and generate a UI schema when it is missing; `normalizeDocument` never throws.',
              es: '`createDocument(input)` / `normalizeDocument(input)` validan JSON estricto (sin funciones), exigen un esquema de objeto, dan un id a cada elemento de UI y generan un UI schema si falta; `normalizeDocument` nunca lanza excepciones.',
            },
            {
              en: '`parseDocument(text)` / `serializeDocument(doc)` for code mode; `ensureIds` / `stripIds` add or remove the builder ids before publishing; `locateField(schema, pointer)` finds a property definition.',
              es: '`parseDocument(text)` / `serializeDocument(doc)` para el modo código; `ensureIds` / `stripIds` añaden o quitan los ids del builder antes de publicar; `locateField(schema, pointer)` encuentra la definición de una propiedad.',
            },
            {
              en: 'Visual and code modes share one document: a parse or compile failure keeps the last valid document and shows diagnostics — the visual model is regenerated from the document, never maintained in parallel.',
              es: 'Los modos visual y de código comparten un documento: un fallo de parseo o de compilación conserva el último documento válido y muestra diagnósticos; el modelo visual se regenera desde el documento, nunca se mantiene en paralelo.',
            },
          ],
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-contracts', note: { en: 'What the builder produces', es: 'Lo que produce el builder' } },
    { id: 'formspec-versioning', note: { en: 'Publish and version the result', es: 'Publica y versiona el resultado' } },
  ],
};

export default content;
