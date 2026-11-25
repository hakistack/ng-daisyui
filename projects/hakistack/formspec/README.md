# @hakistack/formspec

Schema-driven forms without a framework. The **contract is the source of truth**: a JSON Schema 2020-12 data
schema, a JSON Forms-compatible UI schema, and declarative computed values and rules written as JSON — no code in
the contract, no business logic in your app.

- **Headless and framework-agnostic.** Runs in browsers, Node, workers, SSR. No Angular, React, DOM or CSS
  dependency; one runtime dependency (`@cfworker/json-schema`, 6.6 KB gzip).
- **Computed values and rules** with a static dependency graph: only what depends on a change is recomputed, row by
  row for arrays. Cycles and unknown references are compile errors, never silent wrong values.
- **Validation** against the whole contract (JSON Schema + `x-rules`), mapped to the field a user can fix.
- **Explicit policies** for hidden values (`keep` / `clear` / `exclude`) and output shape (`omit` / `null` /
  `default` / `schema`).
- **Safe with untrusted contracts**: no eval, prototype-pollution guards, no remote `$ref` fetching, regex and size
  limits.
- **Same semantics in Rust** for server-side evaluation (`formspec-core`, proven by a shared conformance corpus).

Status: **0.1.0, pre-release.** Engine, render tree, wizard model, builder core and versioning are implemented
and tested here; the Angular adapter (`<fs-form>`, `<fs-wizard>`, `<fs-builder>`, Reactive Forms bridge, ng-daisyui
widgets) is [`@hakistack/formspec-angular`](../formspec-angular/README.md). Open items: [docs/ROADMAP.md](docs/ROADMAP.md).
Example contracts (contact, onboarding, a 400+ field inspection in two versions): [examples/](examples/).

## Install

```bash
npm install @hakistack/formspec
```

## Quick start

```ts
import { createFormSession } from '@hakistack/formspec';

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

session.get('/subtotal');                 // 19.98
session.setValue('/items/0/qty', 3);      // recomputes /items/0/total, then /subtotal
session.setValue('/subtotal', 0);         // { ok: false, diagnostics: [{ code: 'COMPUTED_FIELD', … }] }
session.validate();                       // { valid: false, issues: [{ pointer: '/customer', keyword: 'required', … }] }
session.setValue('/customer', 'Acme');
session.output();                         // { customer: 'Acme', items: [{ qty: 3, price: 9.99, total: 29.97 }], subtotal: 29.97 }
```

Rules in the UI schema:

```ts
const uiSchema = {
  type: 'VerticalLayout',
  elements: [
    { type: 'Control', scope: '#/properties/employed' },
    {
      type: 'Control',
      scope: '#/properties/employer',
      rule: { effect: 'SHOW', condition: { scope: '#/properties/employed', schema: { const: true } } },
      options: { hiddenValues: 'exclude' },
    },
  ],
};
session.field('/employer'); // { visible, enabled, readOnly, required, dirty, touched, issues, … }
```

## Concepts

| | |
|---|---|
| `compileForm({ schema, uiSchema })` | Pure, synchronous compile to a reusable `FormPlan` (cache it; share it across sessions). |
| `createFormSession(planOrDefinition, options)` | Opens a session; picks the engine once (`session.engine` says which and why). |
| `createFormSessionSync(...)` | Same, synchronous, TypeScript engine — for SSR, Node services, tests. |
| `session.setValue / patch / transaction / insertItem / removeItem / moveItem` | Validated, all-or-nothing writes. |
| `session.field(pointer)` | Value plus visible / enabled / read-only / required / dirty / touched / issues. |
| `session.validate()` / `output(options)` / `snapshot()` / `restore()` / `subscribe()` / `dispose()` | Lifecycle. |
| `renderTree(session)` · `createWidgetRegistry()` | Semantic render tree for any UI library; widget resolution with diagnostics. |
| `createWalk(session)` | Wizard / guided walk over the same session (conditional steps, review, resume). |
| `createBuilder(doc)` | Builder core: commands, undo/redo, reference-safe rename/delete, palette. |
| `validateManifest` · `publishContract` · `diffContracts` · `migrateData` · `createMemoryRegistry` · `toOpenApi` | Versioned contracts. |

Expressions: `ref`, `literal`, `count`, `sum`, `min`, `max`, `average`, `all`, `any`, `not`, `compare`, `lookup`,
`cases`, `concat`, `coalesce`, `add`, `sub`, `mul`, `div`, `round`, plus registered plugin operations. Selectors
aggregate over arrays (`/items/*/total`) or over schema annotations (`{ "where": { "x-inspection": { "severity":
"major" } } }`). Normative semantics: [docs/SCHEMA_CONTRACT.md](docs/SCHEMA_CONTRACT.md).

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [Engine design](docs/ENGINE_DESIGN.md) ·
[Schema contract](docs/SCHEMA_CONTRACT.md) · [Performance](docs/PERFORMANCE.md) ·
[WASM strategy](docs/WASM_STRATEGY.md) · [Compatibility / migration](docs/COMPATIBILITY.md) ·
[Plugins](docs/PLUGIN_API.md) · [Builder design](docs/BUILDER_DESIGN.md) · [Roadmap](docs/ROADMAP.md) ·
[Repository audit](docs/REPOSITORY_AUDIT.md)

## License

MIT
