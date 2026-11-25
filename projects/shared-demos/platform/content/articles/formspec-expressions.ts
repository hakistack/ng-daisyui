import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'Computed values (`x-computed`), data rules (`x-rules`) and UI conditions (`{ expr }`) are written in one small **JSON expression language**. It is data, not code: it is never evaluated as JavaScript, every reference is resolved when the contract compiles, and the same semantics run in TypeScript and in Rust.',
      es: 'Los valores calculados (`x-computed`), las reglas de datos (`x-rules`) y las condiciones de UI (`{ expr }`) se escriben en un pequeño **lenguaje de expresiones JSON**. Es un dato, no código: nunca se evalúa como JavaScript, cada referencia se resuelve al compilar el contrato y la misma semántica corre en TypeScript y en Rust.',
    },
  ],
  sections: [
    {
      id: 'values',
      heading: { en: 'Values and truthiness', es: 'Valores y veracidad' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: 'A scalar (`null`, boolean, number, string) is a **literal** — strings are never references. An object has **exactly one key**, the operation. Arrays are not expressions: write `{ "literal": [...] }`.',
              es: 'Un escalar (`null`, booleano, número, cadena) es un **literal**; las cadenas nunca son referencias. Un objeto tiene **exactamente una clave**, la operación. Los arrays no son expresiones: escribe `{ "literal": [...] }`.',
            },
            {
              en: 'A missing value reads as `null`. Numbers are IEEE-754 doubles. `null`, `false`, `0`, `NaN`, `""` and `[]` are false; everything else is true. Any non-finite result is reported and becomes `null`.',
              es: 'Un valor ausente se lee como `null`. Los números son dobles IEEE-754. `null`, `false`, `0`, `NaN`, `""` y `[]` son falsos; todo lo demás es verdadero. Cualquier resultado no finito se reporta y pasa a ser `null`.',
            },
          ],
        },
      ],
    },
    {
      id: 'references',
      heading: { en: 'References and selectors', es: 'Referencias y selectores' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Form', es: 'Forma' },
            { en: 'Meaning', es: 'Significado' },
          ],
          rows: [
            [
              { en: '`{ "ref": "/a/b" }`', es: '`{ "ref": "/a/b" }`' },
              { en: 'Absolute JSON Pointer from the document root.', es: 'Puntero JSON absoluto desde la raíz del documento.' },
            ],
            [
              { en: '`{ "ref": "1/price" }`', es: '`{ "ref": "1/price" }`' },
              {
                en: 'Relative JSON Pointer from the owner location (`0` is the owner itself). From `/items/*/total`, `1/price` reads the same row’s price — this is **row binding**.',
                es: 'Puntero JSON relativo desde la ubicación dueña (`0` es la propia ubicación). Desde `/items/*/total`, `1/price` lee el precio de la misma fila: es el **enlace por fila**.',
              },
            ],
            [
              { en: '`{ "path": "/items/*/total" }`', es: '`{ "path": "/items/*/total" }`' },
              {
                en: 'Selector (aggregates only): every matching location; `*` = every array item or additional property.',
                es: 'Selector (solo agregaciones): cada ubicación que coincide; `*` = cada item de array o propiedad adicional.',
              },
            ],
            [
              {
                en: '`{ "where": { "x-inspection": { "severity": "major" } } }`',
                es: '`{ "where": { "x-inspection": { "severity": "major" } } }`',
              },
              {
                en: 'Selector by annotation: every location whose schema deep-contains the keywords, optionally limited to the subtree at `path`, excluding the owner.',
                es: 'Selector por anotación: cada ubicación cuyo esquema contiene esas palabras clave, opcionalmente limitado al subárbol de `path`, excluyendo la ubicación dueña.',
              },
            ],
            [
              { en: '`filter`', es: '`filter`' },
              {
                en: 'An expression evaluated with each selected location as base (`{ "ref": "0" }` is the selected value). Selectors cannot nest inside a filter.',
                es: 'Una expresión evaluada con cada ubicación seleccionada como base (`{ "ref": "0" }` es el valor seleccionado). Los selectores no pueden anidarse dentro de un filtro.',
              },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'Wildcards are not allowed in `ref`, and the segments `__proto__`, `prototype` and `constructor` are rejected.',
            es: 'No se permiten comodines en `ref`, y se rechazan los segmentos `__proto__`, `prototype` y `constructor`.',
          },
        },
      ],
    },
    {
      id: 'operations',
      heading: { en: 'Operations', es: 'Operaciones' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Operation', es: 'Operación' },
            { en: 'Form', es: 'Forma' },
            { en: 'Result', es: 'Resultado' },
          ],
          rows: [
            [
              { en: '`literal`', es: '`literal`' },
              { en: '`{ "literal": any }`', es: '`{ "literal": any }`' },
              { en: 'the value', es: 'el valor' },
            ],
            [
              { en: '`count`', es: '`count`' },
              { en: '`[expr…]` or selector', es: '`[expr…]` o selector' },
              {
                en: 'number of values that are not `null`/`false` (with `filter`: number of truthy filters)',
                es: 'cantidad de valores que no son `null`/`false` (con `filter`: cantidad de filtros verdaderos)',
              },
            ],
            [
              { en: '`sum`', es: '`sum`' },
              { en: '`[expr…]` or selector', es: '`[expr…]` o selector' },
              {
                en: 'sum of numbers; `null` skipped; other types reported (`TYPE_MISMATCH`) and skipped; empty → `0`',
                es: 'suma de números; `null` se omite; otros tipos se reportan (`TYPE_MISMATCH`) y se omiten; vacío → `0`',
              },
            ],
            [
              { en: '`min` / `max` / `average`', es: '`min` / `max` / `average`' },
              { en: 'same as `sum`', es: 'igual que `sum`' },
              { en: 'as `sum`; empty → `null`', es: 'como `sum`; vacío → `null`' },
            ],
            [
              { en: '`all` / `any`', es: '`all` / `any`' },
              { en: 'same as `sum`', es: 'igual que `sum`' },
              { en: 'truthiness (or `filter`); empty → `true` / `false`', es: 'veracidad (o `filter`); vacío → `true` / `false`' },
            ],
            [
              { en: '`not`', es: '`not`' },
              { en: '`{ "not": expr }`', es: '`{ "not": expr }`' },
              { en: 'negated truthiness', es: 'veracidad negada' },
            ],
            [
              { en: '`compare`', es: '`compare`' },
              { en: '`[left, op, right]`', es: '`[izq, op, der]`' },
              {
                en: '`==` / `!=` JSON equality; `<` `<=` `>` `>=` numbers, or strings by code point, otherwise `false`; `in` / `notIn` need an array on the right; `contains` string-in-string or element-in-array',
                es: '`==` / `!=` igualdad JSON; `<` `<=` `>` `>=` números, o cadenas por código Unicode, si no `false`; `in` / `notIn` necesitan un array a la derecha; `contains` cadena en cadena o elemento en array',
              },
            ],
            [
              { en: '`lookup`', es: '`lookup`' },
              { en: '`{ table, keys: [expr…], default? }`', es: '`{ table, keys: [expr…], default? }`' },
              {
                en: 'walks `table` by each key (object: key as string; array: integer index); own properties only; missing → `default` or `null`',
                es: 'recorre `table` por cada clave (objeto: clave como cadena; array: índice entero); solo propiedades propias; ausente → `default` o `null`',
              },
            ],
            [
              { en: '`cases`', es: '`cases`' },
              { en: '`[{ when, then }…, { else }?]`', es: '`[{ when, then }…, { else }?]`' },
              { en: 'first truthy `when`; else `else` or `null`', es: 'el primer `when` verdadero; si no, `else` o `null`' },
            ],
            [
              { en: '`concat`', es: '`concat`' },
              { en: '`[expr…]`', es: '`[expr…]`' },
              {
                en: 'text; `null` → `""`; numbers with `Number#toString`; booleans `true`/`false`; arrays and objects reported, `""`',
                es: 'texto; `null` → `""`; números con `Number#toString`; booleanos `true`/`false`; arrays y objetos se reportan, `""`',
              },
            ],
            [
              { en: '`coalesce`', es: '`coalesce`' },
              { en: '`[expr…]`', es: '`[expr…]`' },
              { en: 'first non-`null`', es: 'el primero que no es `null`' },
            ],
            [
              { en: '`add` / `mul`', es: '`add` / `mul`' },
              { en: '`[expr…]`', es: '`[expr…]`' },
              {
                en: 'numbers only; any `null` → `null`; other types reported → `null`; empty → `0` / `1`',
                es: 'solo números; cualquier `null` → `null`; otros tipos se reportan → `null`; vacío → `0` / `1`',
              },
            ],
            [
              { en: '`sub` / `div`', es: '`sub` / `div`' },
              { en: '`[a, b]`', es: '`[a, b]`' },
              {
                en: 'as above; `div` by `0` reports `DIVISION_BY_ZERO` → `null`',
                es: 'como arriba; `div` entre `0` reporta `DIVISION_BY_ZERO` → `null`',
              },
            ],
            [
              { en: '`round`', es: '`round`' },
              { en: '`[value]` / `[value, digits]`', es: '`[valor]` / `[valor, dígitos]`' },
              {
                en: 'half away from zero, `digits` a literal integer 0–15 (`1.005` rounds to `1.00`, the IEEE-754 truth)',
                es: 'mitad lejos de cero, `digits` un entero literal 0–15 (`1.005` redondea a `1.00`, la verdad IEEE-754)',
              },
            ],
            [
              { en: '`x:<name>`', es: '`x:<nombre>`' },
              { en: '`[expr…]`', es: '`[expr…]`' },
              {
                en: 'a registered [plugin](/formspec/plugins) operation; unregistered names are compile errors',
                es: 'una operación de [plugin](/formspec/plugins) registrada; los nombres no registrados son errores de compilación',
              },
            ],
          ],
        },
      ],
    },
    {
      id: 'examples',
      heading: { en: 'Examples from the example contracts', es: 'Ejemplos de los contratos de ejemplo' },
      blocks: [
        {
          kind: 'code',
          lang: 'json',
          title: 'onboarding.manifest.json (excerpts)',
          code: `"fullName":  { "x-computed": { "concat": [{ "ref": "1/firstName" }, " ", { "ref": "1/lastName" }] } },
"annualSalary": { "x-computed": { "round": [{ "mul": [
  { "ref": "1/monthlySalary" },
  { "cases": [{ "when": { "compare": [{ "ref": "1/contract" }, "==", "contractor"] }, "then": 12 }, { "else": 14 }] }
] }, 2] } },
"coveredDependents": { "x-computed": { "count": { "path": "/dependents/*/covered", "filter": { "ref": "0" } } } },
"monthlyCost": { "x-computed": { "add": [
  { "lookup": { "table": { "basic": 0, "plus": 40, "premium": 95 }, "keys": [{ "ref": "/plan" }], "default": 0 } },
  { "mul": [{ "ref": "/coveredDependents" },
            { "lookup": { "table": { "basic": 15, "plus": 25, "premium": 45 }, "keys": [{ "ref": "/plan" }], "default": 0 } }] }
] } }`,
        },
        {
          kind: 'code',
          lang: 'json',
          title: 'inspection.v1.manifest.json — count by annotation, score, verdict',
          code: `"severe": { "type": "integer", "x-computed": { "add": [
  { "count": { "path": "/areas", "where": { "x-inspection": { "severity": "severe" } } } },
  { "count": { "path": "/findings/*/severity", "filter": { "compare": [{ "ref": "0" }, "==", "severe"] } } }
] } },
"score": { "type": "number", "x-computed": { "round": [{ "sub": [100, { "add": [
  { "mul": [{ "ref": "/counts/lifeThreatening" }, 30] }, { "mul": [{ "ref": "/counts/severe" }, 8] },
  { "mul": [{ "ref": "/counts/moderate" }, 3] }, { "mul": [{ "ref": "/counts/low" }, 1] }
] }] }, 1] } },
"result": { "type": "string", "x-computed": { "cases": [
  { "when": { "compare": [{ "ref": "/counts/lifeThreatening" }, ">", 0] }, "then": "FAIL — life-threatening deficiency" },
  { "when": { "compare": [{ "ref": "/score" }, "<", 60] }, "then": "FAIL — score below 60" },
  { "else": "PASS" }
] } }`,
        },
        {
          kind: 'code',
          lang: 'json',
          title: 'onboarding.manifest.json — expression condition in a UI rule',
          code: `{
  "type": "Control",
  "scope": "#/properties/agency",
  "rule": { "effect": "SHOW", "condition": { "expr": { "compare": [{ "ref": "/employment/contract" }, "==", "contractor"] } } }
}`,
        },
        {
          kind: 'p',
          text: {
            en: 'In a UI `{ expr }` condition, absolute references are document-absolute and relative references start at the element’s data context (the array item inside a `detail` layout).',
            es: 'En una condición `{ expr }` de UI, las referencias absolutas parten de la raíz del documento y las relativas parten del contexto de datos del elemento (el item del array dentro de un layout `detail`).',
          },
        },
      ],
    },
    {
      id: 'graph',
      heading: { en: 'The dependency graph', es: 'El grafo de dependencias' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: 'References resolve to template nodes at compile time. **Unknown paths are compile errors**, never silent `null`s.',
              es: 'Las referencias se resuelven a nodos plantilla al compilar. **Las rutas desconocidas son errores de compilación**, nunca `null` silenciosos.',
            },
            {
              en: 'Computed values are ranked with Kahn’s algorithm (a DAG). Members of a cycle are reported together (`CIRCULAR_DEPENDENCY`) and disabled; rules and conditions are sinks ranked after all computed values.',
              es: 'Los valores calculados se ordenan con el algoritmo de Kahn (un DAG). Los miembros de un ciclo se reportan juntos (`CIRCULAR_DEPENDENCY`) y se desactivan; las reglas y condiciones son sumideros ordenados después de todos los valores calculados.',
            },
            {
              en: 'A change only runs what depends on it, and row-bound expressions recompute one row, not the array. The [Formspec Lab](/formspec/lab) shows the graph of each example in its Dependencies tab.',
              es: 'Un cambio solo ejecuta lo que depende de él, y las expresiones enlazadas por fila recalculan una fila, no el array. El [Laboratorio de formspec](/formspec/lab) muestra el grafo de cada ejemplo en su pestaña Dependencias.',
            },
          ],
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'The semantics are pinned by a portable corpus (`conformance/expressions.json`: 83 evaluation cases + 12 rejection cases) that both the TypeScript engine and the Rust `formspec-core` crate must pass, so a Rust service evaluates the same contract with identical results.',
            es: 'La semántica está fijada por un corpus portable (`conformance/expressions.json`: 83 casos de evaluación + 12 de rechazo) que deben pasar tanto el motor TypeScript como el crate Rust `formspec-core`, así que un servicio en Rust evalúa el mismo contrato con resultados idénticos.',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-contracts', note: { en: 'Where expressions live in a contract', es: 'Dónde viven las expresiones en un contrato' } },
    { id: 'formspec-plugins', note: { en: 'Add your own operations', es: 'Añade tus propias operaciones' } },
    { id: 'formspec-lab', note: { en: 'Computed values and the graph, live', es: 'Valores calculados y el grafo, en vivo' } },
  ],
};

export default content;
