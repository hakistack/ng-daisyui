# Engine design

Source: `src/plan/*` (compiler), `src/session/*` (runtime), `src/expr/*` (expressions), `src/validation/*`.

## 1. Compiled plan (`compileForm`)

`compileForm({ schema, uiSchema?, resources?, limits?, pluginOps?, trust? }) → FormPlan` is pure and synchronous.
It never throws for author errors; it returns `diagnostics`. A session refuses to open a plan with errors.

**Schema index.** Every subschema is indexed with its base URI and document path; `$id`, `$anchor` and
`$dynamicAnchor` are registered. `$ref` resolves against the index only. `$dynamicRef` is resolved statically
(nearest anchor) for planning; exact dynamic scoping is the validator's job.

**Template nodes.** One `PlanNode` per data location in template form: array items and additional properties use
the wildcard token `*` (`/items/*/qty`). Each node merges its unconditional sources first-wins (base schema, `$ref`
targets, `allOf` members) and records conditional sources (`then`, `else`, `anyOf`, `oneOf`, `dependentSchemas`) so
properties declared only in a branch still get a node (`conditional: true`). Recursive schemas are cut at the first
re-entry (`recursiveOf` points at the ancestor template) and data below keeps resolving through the ancestor.

**Derivations.** Everything derived from data is a `Derivation` owned by a template node:

| kind | from | result |
|---|---|---|
| `computed` | `x-computed` | value written at the owner location |
| `assert` | `x-rules` | pass / fail / not applicable (`when`) |
| `ui-expr` | UI rule `{ expr }` | boolean |
| `ui-schema` | UI rule `{ scope, schema }` | boolean (validator) |
| `required` | `if/then/else`, `dependentRequired`, `dependentSchemas.required` | extra required property names |

**Dependencies.** References resolve at compile time to template nodes. A relative reference keeps the owner's
leading wildcards: `1/qty` from `/items/*/total` depends on `/items/*/qty` with `shared = 1` (row binding). A
selector resolves its `path` and, with `where`, every node of that subtree whose merged schema deep-matches the
`where` object (the owner excluded). Unknown paths are compile errors, never silent `null`s.

**Dependents index.** For each node: derivations depending on it, on an ancestor, or on a descendant (a change at
`/items/3/qty` changes the value of `/items/3` and `/items`; replacing `/items` changes every row). Each entry keeps
how many wildcard bindings can restrict the owner's instances.

**Ranking.** Kahn's algorithm over computed derivations gives ranks (a DAG); members of a cycle are reported
together (`CIRCULAR_DEPENDENCY`) and disabled. Non-computed derivations are sinks ranked after all computed ones.

**UI.** The UI schema is normalized into `PlanUiElement`s: scopes resolve to template nodes (JSON Forms schema
scopes or data pointers), array `detail` layouts get the item template as their data context, rules become
derivations owned by that context, `hiddenValues` is inherited down the tree. Without a UI schema one is generated
(controls in schema order, groups for nested objects) and exposed as `plan.uiSchema`.

## 2. Session

```ts
const session = await createFormSession({ schema, uiSchema }, { data, engine: 'auto' });
session.setValue('/person/name', 'Maria');
session.patch({ '/person/age': 30 });
session.transaction((tx) => { tx.insertItem('/items'); tx.setValue('/items/0/qty', 2); });
const result = session.validate();      // { valid, issues }
const payload = session.output({ empty: 'schema' });
const snap = session.snapshot(); session.restore(snap);
session.dispose();
```

**Writes** are validated before anything changes: pointer syntax and forbidden segments; location exists in the
plan (additional-property keys must match `patternProperties`); target and ancestors are not computed (never
writable); not schema `readOnly` or rule-`READONLY` unless `{ force: true }`; values are sanitized
(`toFrozenJson`: no functions, no `__proto__`, no cycles, finite numbers, depth and array limits). A transaction is
all-or-nothing.

**Propagation** (`settle`): every effective change maps to `(node, bindings)`; the dependents index yields
`(derivation, restriction)` pairs. One pass over `plan.order` (rank order) evaluates pending derivations on the
owner's concrete instances matching the restriction. A computed write enqueues its own dependents, which always
rank higher, so a single pass reaches a fixpoint. Changing `/items/2/price` recomputes `/items/2/total` only, then
the sum. After propagation, `clear` hidden-value policies run; their writes propagate again (bounded rounds,
reported if they do not settle).

**Instances** of a template are enumerated from current data (`*` iterates array indices or undeclared keys).

**Computed values** are written into canonical data; a `null` result removes the value unless the schema type
allows `null`. Runtime problems (division by zero, type mismatch, non-finite results, missing plugins) are reported
in `session.diagnostics` and yield `null` — never a plausible wrong number.

**Presentation** for a concrete pointer: the nearest template (itself or an ancestor) bound to controls; for each
control, effects of the element and every ancestor element (layouts, groups, categories, array control) evaluated
at the matching context instance. `SHOW` rules AND together, `HIDE` rules OR together; same for
`ENABLE`/`DISABLE`; `READONLY` true or `WRITABLE` false makes it read-only. A location is visible if any of its
controls is visible. Locations without controls are `presented: false` and keep `visible: true`.

**Required** = parent's unconditional `required` OR the parent instance's derived requirement lists.

**Validation**: the validator validates canonical data against the whole contract; `x-rules` add issues. Errors are
mapped to the location a user can fix (a `required` error points at the missing property). Visibility never relaxes
the contract.

**Hidden values**: per control `options.hiddenValues` (inherited) or the session default:
`keep` (default, nothing happens), `clear` (value removed when hidden; propagates), `exclude` (kept in canonical
data, dropped from `output()`).

**Output** (`output(options)`) never changes canonical data. `empty: omit | null | default | schema`, `hidden:
policy | keep | exclude`, `computed: include | exclude`, `additional: keep | drop`. `null` is produced only where
the schema type allows it; `schema` builds the complete shape (`default`, else `null` if allowed, else `{}` / `[]`).

**Lifecycle**: `dirty`, `isDirty(p)`, `touch(p)`, `touchAll()`, `reset(data?)`, `snapshot()` / `restore()` (refuses
snapshots of another contract hash), `subscribe()` (one event per transaction), `dispose()` (final; later calls
throw `DISPOSED`), `fingerprint()` (canonical data + derived state, used for engine parity).

## 3. Engine selection

`createFormSession(input, { engine: 'auto' | 'typescript' | 'wasm' })` resolves the engine **once**. `session.engine`
reports `{ mode, requested, reason }`. `wasm` fails with `ENGINE_UNAVAILABLE` if it cannot be honored; `auto` falls
back with the reason recorded. A running session never changes engine. `createFormSessionSync` (TypeScript only) is
for SSR, Node services and tests. Current state: no WASM kernel is registered — see WASM_STRATEGY.md for the
measurements behind that.

## 4. Known limitations (tracked in ROADMAP.md)

- Selectors cannot nest inside a selector `filter` (compile error, not silent).
- Conditional requirements nested inside `then`/`else` subobjects are enforced by validation but not surfaced as
  `required` on the field.
- Validation runs on the whole document (2.2 ms p50 for 3,000 filled fields); subtree validation is not
  implemented.
- `clear` / `exclude` scans controlled locations on each write; fine at measured sizes, optimizable by tracking only
  locations whose rules changed.
- Computed values inside recursive schemas are rejected.
