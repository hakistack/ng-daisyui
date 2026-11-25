import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'formspec assumes that **schemas, UI schemas and data are untrusted**: a contract may come from a server, a database, a builder or a user. Accepting one must never run code, reach the network, freeze the tab or corrupt objects. These guarantees hold in the engine itself, not in an adapter.',
      es: 'formspec asume que **los esquemas, los UI schemas y los datos no son de confianza**: un contrato puede venir de un servidor, una base de datos, un builder o un usuario. Aceptar uno nunca debe ejecutar código, acceder a la red, congelar la pestaña ni corromper objetos. Estas garantías se cumplen en el propio motor, no en un adaptador.',
    },
  ],
  sections: [
    {
      id: 'guarantees',
      heading: { en: 'What the engine guarantees', es: 'Qué garantiza el motor' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Threat', es: 'Amenaza' },
            { en: 'Defense', es: 'Defensa' },
          ],
          rows: [
            [
              { en: 'Code in the contract', es: 'Código en el contrato' },
              {
                en: 'None possible. Expressions are a JSON AST, never evaluated as JavaScript: no `eval`, no `new Function`, no string expressions, no function-valued schema members. New capability = a new JSON operation or a plugin the app registers.',
                es: 'Imposible. Las expresiones son un AST en JSON, nunca se evalúan como JavaScript: nada de `eval`, ni `new Function`, ni expresiones en cadenas, ni miembros del esquema con funciones. Nueva capacidad = una nueva operación JSON o un plugin que registra la app.',
              },
            ],
            [
              { en: 'Prototype pollution', es: 'Prototype pollution' },
              {
                en: '`__proto__`, `prototype` and `constructor` keys are dropped on ingest and rejected in pointers and references; data is copied into frozen, plain JSON (`toFrozenJson`).',
                es: 'Las claves `__proto__`, `prototype` y `constructor` se descartan al ingresar y se rechazan en punteros y referencias; los datos se copian a JSON simple y congelado (`toFrozenJson`).',
              },
            ],
            [
              { en: 'Network access through `$ref`', es: 'Acceso a la red mediante `$ref`' },
              {
                en: 'Remote `$ref` resolves only against resources you register. Nothing is fetched — also in `fromOpenApi` (`REMOTE_REF_BLOCKED`).',
                es: 'Un `$ref` remoto solo se resuelve contra los recursos que registras. No se descarga nada, tampoco en `fromOpenApi` (`REMOTE_REF_BLOCKED`).',
              },
            ],
            [
              { en: 'ReDoS (catastrophic regex)', es: 'ReDoS (regex catastrófica)' },
              {
                en: 'Patterns must compile with the `u` flag, are length-limited, and quantified groups that contain a quantifier or alternation (`(a+)+`, `(a|ab)*`) or back-references are rejected (`UNSAFE_PATTERN`) — a heuristic that rejects some safe patterns on purpose. Opt out only for schemas you trust: `compileForm({ …, trust: { allowSuspiciousPatterns: true } })`.',
                es: 'Los patrones deben compilar con la bandera `u`, tienen límite de longitud y se rechazan los grupos cuantificados que contienen un cuantificador o una alternativa (`(a+)+`, `(a|ab)*`) o las referencias hacia atrás (`UNSAFE_PATTERN`): una heurística que rechaza a propósito algunos patrones seguros. Desactívala solo para esquemas de confianza: `compileForm({ …, trust: { allowSuspiciousPatterns: true } })`.',
              },
            ],
            [
              { en: 'Resource exhaustion', es: 'Agotamiento de recursos' },
              {
                en: 'Size, depth, `$ref` chain and expression limits checked at compile time (or on write, for data) and reported as `LIMIT_EXCEEDED`.',
                es: 'Límites de tamaño, profundidad, cadena de `$ref` y expresiones comprobados al compilar (o al escribir, para los datos) y reportados como `LIMIT_EXCEEDED`.',
              },
            ],
            [
              { en: 'Silent wrong values', es: 'Valores erróneos silenciosos' },
              {
                en: 'Unknown references and cycles are compile errors; runtime problems (division by zero, type mismatch, non-finite numbers) yield `null` with a diagnostic, never a plausible wrong number. Computed locations can never be written, not even with `force`.',
                es: 'Las referencias desconocidas y los ciclos son errores de compilación; los problemas en tiempo de ejecución (división por cero, tipos incompatibles, números no finitos) dan `null` con un diagnóstico, nunca un número equivocado pero creíble. Las ubicaciones calculadas nunca se pueden escribir, ni siquiera con `force`.',
              },
            ],
            [
              { en: 'Plugins named by a contract', es: 'Plugins nombrados por un contrato' },
              {
                en: 'A contract can name a plugin but never load one: an unregistered `x:<op>` is a compile error, and a plan compiled with an operation refuses to open without it.',
                es: 'Un contrato puede nombrar un plugin pero nunca cargarlo: un `x:<op>` no registrado es un error de compilación, y un plan compilado con una operación se niega a abrir sin ella.',
              },
            ],
          ],
        },
      ],
    },
    {
      id: 'limits',
      heading: { en: 'Default limits', es: 'Límites por defecto' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { DEFAULT_LIMITS, compileForm } from '@hakistack/formspec';

DEFAULT_LIMITS;
// { maxSchemaDepth: 32, maxPlanNodes: 20_000, maxRefDepth: 32, maxExpressionNodes: 2_000, maxExpressionDepth: 32,
//   maxPatternLength: 1_000, maxArrayItems: 10_000, maxDataDepth: 64, maxUiElements: 20_000 }

const plan = compileForm({ schema, uiSchema, limits: { maxPlanNodes: 2_000, maxArrayItems: 500 } }); // tighten for public input`,
        },
      ],
    },
    {
      id: 'boundary',
      heading: { en: 'Where the trust boundary is', es: 'Dónde está la frontera de confianza' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: '**Browser validation is a UX feature, not a security boundary.** Validate the same contract on the server: formspec runs in Node unchanged, and the Rust `formspec-core` crate evaluates the same expressions with identical results.',
              es: '**La validación en el navegador es una función de experiencia de usuario, no una frontera de seguridad.** Valida el mismo contrato en el servidor: formspec corre en Node sin cambios, y el crate Rust `formspec-core` evalúa las mismas expresiones con resultados idénticos.',
            },
            {
              en: 'Use `output({ hidden: "policy" })` (the default) and `computed: "exclude"` when the server recomputes values — never trust a computed value sent by a client.',
              es: 'Usa `output({ hidden: "policy" })` (por defecto) y `computed: "exclude"` cuando el servidor recalcula los valores: nunca confíes en un valor calculado que envía un cliente.',
            },
            {
              en: 'Contract `integrity` (SHA-256) detects changes to a published version; it does not say who published it. Authenticate where contracts come from as you would any configuration.',
              es: 'La `integrity` del contrato (SHA-256) detecta cambios en una versión publicada; no dice quién la publicó. Autentica el origen de los contratos como harías con cualquier configuración.',
            },
            {
              en: 'Plugins run in your process with your privileges: review them like any dependency.',
              es: 'Los plugins corren en tu proceso con tus privilegios: revísalos como cualquier dependencia.',
            },
          ],
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-plugins', note: { en: 'The plugin trust model', es: 'El modelo de confianza de los plugins' } },
    { id: 'formspec-contracts', note: { en: 'What a contract may contain', es: 'Qué puede contener un contrato' } },
  ],
};

export default content;
