import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'A form contract is three JSON documents: a **data schema** (JSON Schema 2020-12), an optional **UI schema** (the JSON Forms vocabulary) and a **manifest** that names and versions them. Contracts contain no executable code, so they can be stored, diffed, published by a server and validated again on the backend.',
      es: 'Un contrato de formulario son tres documentos JSON: un **esquema de datos** (JSON Schema 2020-12), un **UI schema** opcional (el vocabulario de JSON Forms) y un **manifiesto** que les da nombre y versión. Los contratos no contienen código ejecutable, así que se pueden guardar, comparar, publicar desde un servidor y validar de nuevo en el backend.',
    },
  ],
  sections: [
    {
      id: 'data-schema',
      heading: { en: 'Data schema', es: 'Esquema de datos' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: 'Dialect **2020-12**. `$schema` may be omitted; any other dialect is rejected (`UNSUPPORTED_FEATURE`). Standard keywords keep their standard meaning.',
              es: 'Dialecto **2020-12**. `$schema` puede omitirse; cualquier otro dialecto se rechaza (`UNSUPPORTED_FEATURE`). Las palabras clave estándar conservan su significado estándar.',
            },
            {
              en: '`format` is an **annotation** by default (2020-12 semantics). Assert it per session: `formats: { mode: "assert", formats: ["email", "date"] }`.',
              es: '`format` es una **anotación** por defecto (semántica de 2020-12). Para validarlo, por sesión: `formats: { mode: "assert", formats: ["email", "date"] }`.',
            },
            {
              en: '`$ref` resolves within the document, its embedded `$id` resources and the `resources` you register. **Nothing is fetched.**',
              es: '`$ref` se resuelve dentro del documento, sus recursos `$id` embebidos y los `resources` que registres. **No se descarga nada.**',
            },
            {
              en: 'Patterns must compile with the `u` flag, are limited in length and are rejected when they look catastrophic (`UNSAFE_PATTERN`) unless the schema is explicitly trusted.',
              es: 'Los patrones deben compilar con la bandera `u`, tienen un límite de longitud y se rechazan si parecen catastróficos (`UNSAFE_PATTERN`) salvo que el esquema sea de confianza explícita.',
            },
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'Measured compliance of the default validator on the official JSON-Schema-Test-Suite (`Test-JSON-Schema-Acceptance-1.041`): required **1268/1300 (97.5 %)**, optional 153/160, optional formats 786/910 with assertion on. Known gaps: `$dynamicRef`, metaschema validation through `$schema`, some remote/`$id` edge cases, `$vocabulary`, IDN/IRI formats. CI fails on any change in either direction.',
            es: 'Cumplimiento medido del validador por defecto en la JSON-Schema-Test-Suite oficial (`Test-JSON-Schema-Acceptance-1.041`): obligatorios **1268/1300 (97,5 %)**, opcionales 153/160, formatos opcionales 786/910 con validación activa. Huecos conocidos: `$dynamicRef`, validación del metaesquema vía `$schema`, algunos casos límite de remotos/`$id`, `$vocabulary`, formatos IDN/IRI. El CI falla ante cualquier cambio, en cualquier dirección.',
          },
        },
      ],
    },
    {
      id: 'extensions',
      heading: { en: 'Extension keywords', es: 'Palabras clave de extensión' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Standard validators ignore them, so the same schema still works with any JSON Schema tool.',
            es: 'Los validadores estándar las ignoran, así que el mismo esquema sigue funcionando con cualquier herramienta de JSON Schema.',
          },
        },
        {
          kind: 'table',
          head: [
            { en: 'Keyword', es: 'Palabra clave' },
            { en: 'Where', es: 'Dónde' },
            { en: 'Meaning', es: 'Significado' },
          ],
          rows: [
            [
              { en: '`x-computed`', es: '`x-computed`' },
              { en: 'any location', es: 'cualquier ubicación' },
              {
                en: 'An [expression](/formspec/expressions) whose result is the location’s value. Implies read-only: writes fail with `COMPUTED_FIELD`. A `null` result removes the value unless the type allows `null`.',
                es: 'Una [expresión](/formspec/expressions) cuyo resultado es el valor de la ubicación. Implica solo lectura: las escrituras fallan con `COMPUTED_FIELD`. Un resultado `null` elimina el valor salvo que el tipo permita `null`.',
              },
            ],
            [
              { en: '`x-rules`', es: '`x-rules`' },
              { en: 'object schemas', es: 'esquemas de objeto' },
              {
                en: '`[{ id, assert, message, path?, when? }]`. When `when` is truthy (or absent) and `assert` is falsy, an issue with keyword `x-rules` is reported at `path` (relative pointer from the object, default `0`). Rules add constraints; they never relax JSON Schema.',
                es: '`[{ id, assert, message, path?, when? }]`. Cuando `when` es verdadero (o no está) y `assert` es falso, se reporta un error con keyword `x-rules` en `path` (puntero relativo desde el objeto, por defecto `0`). Las reglas añaden restricciones; nunca relajan JSON Schema.',
              },
            ],
            [
              { en: '`x-<anything>`', es: '`x-<lo-que-sea>`' },
              { en: 'any location', es: 'cualquier ubicación' },
              {
                en: 'Free annotation, selectable by expressions with `{ "where": { … } }` (count every field annotated `x-inspection.severity: "major"`).',
                es: 'Anotación libre, seleccionable desde expresiones con `{ "where": { … } }` (cuenta cada campo anotado `x-inspection.severity: "major"`).',
              },
            ],
          ],
        },
        {
          kind: 'code',
          lang: 'json',
          title: 'A cross-field rule (onboarding example)',
          code: `{
  "type": "object",
  "properties": {
    "person": { "type": "object", "properties": { "birthDate": { "type": "string", "format": "date" } } },
    "employment": { "type": "object", "properties": { "startDate": { "type": "string", "format": "date" } } }
  },
  "x-rules": [
    {
      "id": "start-after-birth",
      "when": { "all": [{ "ref": "/person/birthDate" }, { "ref": "/employment/startDate" }] },
      "assert": { "compare": [{ "ref": "/employment/startDate" }, ">", { "ref": "/person/birthDate" }] },
      "message": "The start date must be after the birth date.",
      "path": "0/employment/startDate"
    }
  ]
}`,
        },
        {
          kind: 'note',
          tone: 'tip',
          text: {
            en: 'Express data validity in JSON Schema first (`required`, `if/then/else`, `dependentRequired`, …) so any compliant validator agrees; use `x-rules` only for what JSON Schema cannot say, such as comparisons between fields.',
            es: 'Expresa primero la validez de los datos en JSON Schema (`required`, `if/then/else`, `dependentRequired`, …) para que cualquier validador compatible esté de acuerdo; usa `x-rules` solo para lo que JSON Schema no puede decir, como comparar campos entre sí.',
          },
        },
      ],
    },
    {
      id: 'ui-schema',
      heading: { en: 'UI schema', es: 'UI schema' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Elements from JSON Forms: `Control` (`scope`, `label`), `VerticalLayout`, `HorizontalLayout`, `Group`, `Categorization` (of `Category` or nested `Categorization`), `Category` and `Label`. Every element may carry `rule`, `options` and `i18n`.',
            es: 'Elementos de JSON Forms: `Control` (`scope`, `label`), `VerticalLayout`, `HorizontalLayout`, `Group`, `Categorization` (de `Category` o `Categorization` anidados), `Category` y `Label`. Cualquier elemento puede llevar `rule`, `options` e `i18n`.',
          },
        },
        {
          kind: 'list',
          items: [
            {
              en: '`scope`: a JSON Forms schema scope (`#/properties/a/items/properties/b`) or a data pointer (`/a/0/b`). Inside an array control’s `options.detail`, scopes are relative to the item.',
              es: '`scope`: un scope de esquema de JSON Forms (`#/properties/a/items/properties/b`) o un puntero de datos (`/a/0/b`). Dentro del `options.detail` de un control de array, los scopes son relativos al item.',
            },
            {
              en: '`rule`: `{ effect, condition }` with effects `SHOW HIDE ENABLE DISABLE READONLY WRITABLE`. Conditions: `{ scope, schema, failWhenUndefined? }` (validated; **formspec defaults `failWhenUndefined` to `true`**), `{ expr }` (a formspec expression) or `{ type: "AND" | "OR", conditions }`.',
              es: '`rule`: `{ effect, condition }` con efectos `SHOW HIDE ENABLE DISABLE READONLY WRITABLE`. Condiciones: `{ scope, schema, failWhenUndefined? }` (validada; **formspec pone `failWhenUndefined` a `true` por defecto**), `{ expr }` (una expresión de formspec) o `{ type: "AND" | "OR", conditions }`.',
            },
            {
              en: 'formspec extensions: `rules` (several rules per element), `id` (stable element id, used by builders and the wizard), `options.hiddenValues` (`keep | clear | exclude`, inherited), `options.widget` (semantic widget id), `options.placeholder` / `help` / `tone` / `layout` / `icon` / `priority`, and `options.variant` on a `Categorization`: `tabs | stepper | accordion | sections`.',
              es: 'Extensiones de formspec: `rules` (varias reglas por elemento), `id` (id estable del elemento, lo usan los builders y el asistente), `options.hiddenValues` (`keep | clear | exclude`, heredado), `options.widget` (id semántico de widget), `options.placeholder` / `help` / `tone` / `layout` / `icon` / `priority`, y `options.variant` en un `Categorization`: `tabs | stepper | accordion | sections`.',
            },
            {
              en: 'No CSS classes and no framework or theme names in the UI schema: adapters map the semantics to their widgets.',
              es: 'Nada de clases CSS ni nombres de framework o tema en el UI schema: los adaptadores traducen la semántica a sus widgets.',
            },
          ],
        },
        {
          kind: 'code',
          lang: 'json',
          title: 'A conditional control',
          code: `{
  "type": "Control",
  "scope": "#/properties/phone",
  "rule": {
    "effect": "SHOW",
    "condition": { "scope": "#/properties/preferredContact", "schema": { "const": "phone" } }
  },
  "options": { "hiddenValues": "exclude", "placeholder": "+52 55 1234 5678" }
}`,
        },
        {
          kind: 'p',
          text: {
            en: 'Widget ids resolved by default (highest rank wins): `text`, `number`, `integer`, `checkbox`, `group`, `array`, `email`, `url`, `date`, `datetime`, `time` (from type and format), `select` / `multiselect` (from `enum` or `oneOf` of `const`s), `output` (computed), and by `options.widget`: `textarea`, `password`, `radio`, `toggle`, `range`, `color`, `tel`.',
            es: 'Ids de widget resueltos por defecto (gana el rango más alto): `text`, `number`, `integer`, `checkbox`, `group`, `array`, `email`, `url`, `date`, `datetime`, `time` (por tipo y formato), `select` / `multiselect` (por `enum` o `oneOf` de `const`), `output` (calculado), y por `options.widget`: `textarea`, `password`, `radio`, `toggle`, `range`, `color`, `tel`.',
          },
        },
      ],
    },
    {
      id: 'manifest',
      heading: { en: 'Manifest', es: 'Manifiesto' },
      blocks: [
        {
          kind: 'code',
          lang: 'json',
          code: `{
  "formspec": "1",
  "id": "acme.onboarding",
  "version": "3.2.0",
  "status": "published",
  "title": "Employee onboarding",
  "schema": { "…": "…" },
  "uiSchema": { "…": "…" },
  "extensions": "1",
  "engine": { "formspec": ">=0.1 <1" },
  "plugins": [{ "name": "geo", "version": "^1", "required": false }],
  "locales": { "es": { "name.label": "Nombre" } },
  "operations": { "submit": "createOnboarding", "draft": "saveOnboardingDraft" },
  "migratesFrom": { "version": "3.1.0", "operations": [{ "op": "rename", "from": "/phone", "to": "/contact/phone" }] },
  "integrity": { "algorithm": "sha-256", "digest": "…" }
}`,
        },
        {
          kind: 'list',
          items: [
            {
              en: '`version` is the form’s semantic version, unrelated to the JSON Schema dialect. Published versions are immutable.',
              es: '`version` es la versión semántica del formulario, sin relación con el dialecto de JSON Schema. Las versiones publicadas son inmutables.',
            },
            {
              en: '`operations` names backend operations (typically OpenAPI `operationId`s); `toOpenApi` turns each into an endpoint.',
              es: '`operations` nombra operaciones del backend (normalmente `operationId` de OpenAPI); `toOpenApi` convierte cada una en un endpoint.',
            },
            {
              en: '`integrity` is SHA-256 over the canonical serialization (sorted keys) of the manifest without `integrity`; `publishContract` fills it and `verifyContract` checks it. `validateManifest` checks the envelope and compiles schema and UI schema without throwing.',
              es: '`integrity` es SHA-256 sobre la serialización canónica (claves ordenadas) del manifiesto sin `integrity`; `publishContract` lo rellena y `verifyContract` lo comprueba. `validateManifest` revisa la envoltura y compila esquema y UI schema sin lanzar excepciones.',
            },
          ],
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'The four example contracts of the package (contact, onboarding, inspection v1 and v2) are open in the [Formspec Lab](/formspec/lab), with their schema and UI schema in the inspector.',
            es: 'Los cuatro contratos de ejemplo del paquete (contacto, alta, inspección v1 y v2) están abiertos en el [Laboratorio de formspec](/formspec/lab), con su esquema y su UI schema en el inspector.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-expressions', note: { en: 'The expression language', es: 'El lenguaje de expresiones' } },
    { id: 'formspec-versioning', note: { en: 'Publish, diff and migrate contracts', es: 'Publica, compara y migra contratos' } },
    { id: 'formspec-security', note: { en: 'Why contracts are safe to accept', es: 'Por qué es seguro aceptar contratos' } },
  ],
};

export default content;
