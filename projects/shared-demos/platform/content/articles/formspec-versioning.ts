import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'Forms change while their data lives on: a field is renamed, a limit gets stricter, a section appears. formspec treats a contract as a versioned artifact — publish it sealed, compare versions semantically, migrate stored data with a report you can show to a person, and describe it to backends with OpenAPI 3.1.',
      es: 'Los formularios cambian mientras sus datos siguen existiendo: se renombra un campo, un límite se vuelve más estricto, aparece una sección. formspec trata un contrato como un artefacto versionado: publícalo sellado, compara versiones semánticamente, migra los datos guardados con un informe que se le puede enseñar a una persona y descríbelo a los backends con OpenAPI 3.1.',
    },
  ],
  sections: [
    {
      id: 'publish',
      heading: { en: 'Validate, publish, verify', es: 'Validar, publicar, verificar' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { publishContract, validateManifest, verifyContract } from '@hakistack/formspec';

const { manifest, diagnostics } = validateManifest(input);   // never throws; manifest only when there are no errors
const sealed = await publishContract(manifest!);            // deep-frozen copy, status 'published', SHA-256 integrity
await verifyContract(sealed);                               // true when integrity matches the content`,
        },
        {
          kind: 'p',
          text: {
            en: '`publishContract` throws `INVALID_MANIFEST` when the manifest has errors or is deprecated. The digest (`contractDigest`) is SHA-256 over the canonical serialization (sorted keys) of the manifest without `integrity`, computed with `crypto.subtle` — it works in browsers and Node.',
            es: '`publishContract` lanza `INVALID_MANIFEST` si el manifiesto tiene errores o está obsoleto. El digest (`contractDigest`) es SHA-256 sobre la serialización canónica (claves ordenadas) del manifiesto sin `integrity`, calculado con `crypto.subtle`: funciona en navegadores y en Node.',
          },
        },
      ],
    },
    {
      id: 'registry',
      heading: { en: 'Registry', es: 'Registro' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { createContractRegistry, createMemoryRegistry } from '@hakistack/formspec';

const registry = createMemoryRegistry();          // or createContractRegistry(storage) over any text storage
await registry.saveDraft(draft);                  // drafts are mutable
await registry.publish('acme.onboarding', '3.2.0'); // sealed and immutable from now on
await registry.latest('acme.onboarding');         // highest published version by semver (deprecated skipped)
await registry.list('acme.onboarding');           // [{ id, version, status, digest? }, …]
await registry.deprecate('acme.onboarding', '3.1.0');`,
        },
        {
          kind: 'p',
          text: {
            en: 'A `ContractStorage` is three async methods (`read`, `write`, `keys(prefix)`), so the registry runs on memory, IndexedDB, a database row or an object store. Every read of a sealed version verifies its integrity.',
            es: 'Un `ContractStorage` son tres métodos asíncronos (`read`, `write`, `keys(prefix)`), así que el registro funciona sobre memoria, IndexedDB, una fila de base de datos o un object store. Cada lectura de una versión sellada verifica su integridad.',
          },
        },
      ],
    },
    {
      id: 'diff',
      heading: { en: 'Semantic diff', es: 'Diff semántico' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { diffContracts, suggestRenames } from '@hakistack/formspec';

const diff = diffContracts(v1, v2);   // manifests, or { schema, uiSchema } pairs
diff.breaking;                        // true
diff.summary;                         // { added, removed, renamed, changed }
diff.changes;                         // [{ kind: 'renamed', pointer: '/observations', breaking: true, declared: true, reason }, …]
suggestRenames(diff);                 // candidates with the migration operation to declare — never applied`,
        },
        {
          kind: 'p',
          text: {
            en: 'Changes are compared by plan template pointer: `added`, `removed`, `renamed`, `type-changed`, `required-changed`, `constraint-changed`, `computed-changed`, `rule-changed`, `ui-rule-changed`. A change is **breaking** when data valid under the old version may be rejected by the new one, or when values are no longer understood at the same location:',
            es: 'Los cambios se comparan por puntero plantilla del plan: `added`, `removed`, `renamed`, `type-changed`, `required-changed`, `constraint-changed`, `computed-changed`, `rule-changed`, `ui-rule-changed`. Un cambio es **incompatible** cuando datos válidos en la versión anterior pueden ser rechazados por la nueva, o cuando los valores ya no se entienden en la misma ubicación:',
          },
        },
        {
          kind: 'list',
          items: [
            {
              en: 'Removed location, rename or move: breaking. An added location is breaking only when statically required under a parent that already existed.',
              es: 'Ubicación eliminada, renombrada o movida: incompatible. Una ubicación añadida solo es incompatible si es obligatoria de forma estática bajo un padre que ya existía.',
            },
            {
              en: 'Type changed: breaking unless every old type is still accepted (`integer` is accepted by `number`). Newly required, bounds tightened or added, `pattern` / `const` / `format` added or changed, `enum` values removed: breaking. Relaxing is not.',
              es: 'Tipo cambiado: incompatible salvo que se sigan aceptando todos los tipos anteriores (`number` acepta `integer`). Nueva obligatoriedad, límites más estrictos o nuevos, `pattern` / `const` / `format` añadidos o cambiados, valores de `enum` eliminados: incompatible. Relajar no lo es.',
            },
            {
              en: 'A writable location becoming computed: breaking (clients can no longer write it). A changed formula, or a computed location becoming writable: not breaking. Data rules added or changed: breaking; UI rule changes: never breaking.',
              es: 'Una ubicación escribible que pasa a ser calculada: incompatible (los clientes ya no pueden escribirla). Una fórmula cambiada, o una ubicación calculada que pasa a ser escribible: compatible. Reglas de datos añadidas o cambiadas: incompatible; cambios en reglas de UI: nunca incompatibles.',
            },
            {
              en: 'Operations declared in the new manifest’s `migratesFrom` make a change *migratable* (`declared: true`), not non-breaking.',
              es: 'Las operaciones declaradas en `migratesFrom` del nuevo manifiesto hacen que un cambio sea *migrable* (`declared: true`), no compatible.',
            },
          ],
        },
      ],
    },
    {
      id: 'migrate',
      heading: { en: 'Data migration with a report', es: 'Migración de datos con informe' },
      blocks: [
        {
          kind: 'code',
          lang: 'json',
          title: 'inspection.v2.manifest.json',
          code: `"migratesFrom": { "version": "1.0.0", "operations": [{ "op": "rename", "from": "/findings", "to": "/observations" }] }`,
        },
        {
          kind: 'code',
          lang: 'ts',
          code: `import { migrateData, migrateSnapshot } from '@hakistack/formspec';

const { data, report } = migrateData(storedV1Data, v2.migratesFrom!.operations, { to: { schema: v2.schema, uiSchema: v2.uiSchema } });
report.renamed;            // [{ from: '/findings', to: '/observations' }]
report.validation;         // [{ pointer: '/observations/0/notes', keyword: 'maxLength', … }] — v2 tightened the limit
report.potentialDataLoss;  // lossy conversions, data at locations v2 does not have (kept in data)
report.manualDecisions;    // steps skipped because they would overwrite or discard values

// A saved session: data, initial and touched pointers follow the renames.
const { snapshot } = migrateSnapshot(savedSnapshot, ops, { to: v2Plan, toPlanHash: v2Plan.hash });`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'Operations: `rename` / `move` (`from`, `to`), `remove` (`path`), `add` (`path`, `value?`), `convert` (`path`, `to` type, `mode: "strict" | "lenient"`). `*` matches every item or member, and wildcards in `from` bind in order to those in `to` (`/items/*/qty` renames the field in every row).',
              es: 'Operaciones: `rename` / `move` (`from`, `to`), `remove` (`path`), `add` (`path`, `value?`), `convert` (`path`, tipo `to`, `mode: "strict" | "lenient"`). `*` coincide con cada item o miembro, y los comodines de `from` se enlazan en orden con los de `to` (`/items/*/qty` renombra el campo en cada fila).',
            },
            {
              en: 'Never mutates the input. `strict` conversion only takes lossless steps; `lenient` does its best and flags lossy steps. The result is validated against the target (formats as annotations, `x-rules` not evaluated).',
              es: 'Nunca muta la entrada. La conversión `strict` solo da pasos sin pérdida; `lenient` hace lo posible y marca los pasos con pérdida. El resultado se valida contra el destino (formatos como anotaciones, `x-rules` sin evaluar).',
            },
          ],
        },
        {
          kind: 'note',
          tone: 'tip',
          text: {
            en: 'Try it in the [Formspec Lab](/formspec/lab): open Inspection v2 to see the v1 → v2 diff, then press “Migrate v1 data” and load the result into the v2 session.',
            es: 'Pruébalo en el [Laboratorio de formspec](/formspec/lab): abre Inspección v2 para ver el diff v1 → v2, pulsa “Migrar datos de la v1” y carga el resultado en la sesión v2.',
          },
        },
      ],
    },
    {
      id: 'openapi',
      heading: { en: 'OpenAPI 3.1', es: 'OpenAPI 3.1' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { fromOpenApi, toOpenApi } from '@hakistack/formspec';

const doc = toOpenApi(manifest, { title: 'Onboarding API', serverUrl: 'https://api.example.com' });
// components.schemas.AcmeOnboarding (+ hoisted $defs) and one POST /forms/acme.onboarding/<key> per manifest operation,
// with a 422 FormspecValidationErrors response.

const { schema, diagnostics } = fromOpenApi(openApiJson, { operationId: 'createOnboarding' });`,
        },
        {
          kind: 'p',
          text: {
            en: '`toOpenApi` keeps `x-*` keywords (OpenAPI allows extensions) and declares the 2020-12 dialect. `fromOpenApi` extracts one operation’s JSON request body as a self-contained schema: referenced `components.schemas` are collected into `$defs`; references outside the document are reported (`REMOTE_REF_BLOCKED`), never fetched.',
            es: '`toOpenApi` conserva las palabras clave `x-*` (OpenAPI admite extensiones) y declara el dialecto 2020-12. `fromOpenApi` extrae el cuerpo JSON de una operación como un esquema autocontenido: los `components.schemas` referenciados se reúnen en `$defs`; las referencias fuera del documento se reportan (`REMOTE_REF_BLOCKED`) y nunca se descargan.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-contracts', note: { en: 'The manifest fields', es: 'Los campos del manifiesto' } },
    {
      id: 'formspec-security',
      note: { en: 'Integrity is not a trust boundary on its own', es: 'La integridad no es una frontera de confianza por sí sola' },
    },
    { id: 'formspec-lab', note: { en: 'Diff and migrate the inspection contract', es: 'Compara y migra el contrato de inspección' } },
  ],
};

export default content;
