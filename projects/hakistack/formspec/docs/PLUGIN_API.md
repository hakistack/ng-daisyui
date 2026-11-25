# Plugin API

## Trust model

A plugin is **code the application passes in**. A contract may name a plugin (manifest `plugins`, expression
`x:<op>`), but naming never loads or runs anything: an unregistered operation is a compile error
(`UNKNOWN_OPERATION`), and a plan compiled with an operation refuses to open a session that does not provide it.
Plugins run in the application's own process with its privileges; review them like any dependency.

## Implemented: expression operations

```ts
import { createFormSession, type FormspecPlugin } from '@hakistack/formspec';

const geo: FormspecPlugin = {
  name: 'geo',
  version: '1.0.0',
  operations: {
    distanceKm: ([a, b]) => haversine(a as LatLng, b as LatLng),
  },
};

const session = await createFormSession(contract, { plugins: [geo] });
// schema: { "x-computed": { "x:distanceKm": [{ "ref": "/from" }, { "ref": "/to" }] } }
```

Rules for operations: pure and deterministic (same input → same output, no I/O, no time, no randomness);
synchronous; arguments are already-evaluated JSON values; return JSON (`undefined` becomes `null`); a thrown error
is reported (`TYPE_MISMATCH`) and yields `null`. Operation names are global within a session; registering one twice
is an error. A plan that uses plugin operations is not eligible for a WASM kernel (`supports(plan)` must say why).

## Other extension points

| Extension point | Shape | Notes |
|---|---|---|
| Widgets | **implemented**: `createWidgetRegistry` (core testers) + `provideFormspec({ widgets, registrations })` (Angular components, eager or `{ load }`) | declarative, serializable testers with deterministic tie-breaking |
| Formats | `formats: Record<name, (value: string) => boolean>` on the validator factory | asserted only when listed in the session's format policy |
| Validator adapters | `SchemaValidatorFactory` | implemented port; Hyperjump (strict compliance) and a Rust/WASM validator are candidates |
| Async checks | **implemented**: `FormspecPlugin.checks: Record<name, (args, { signal }) => Promise<boolean \| string \| null>>`, referenced by `x-checks` | run on demand (`runChecks`, `validateAsync`; Angular: blur / submit / wizard step), never per keystroke; cached by argument values; deduplicated; `timeoutMs`; `onError: 'fail'` by default; abortable |
| Registry / storage | **implemented**: `createContractRegistry(storage)` over a small text-storage interface; `createMemoryRegistry()` | published versions immutable, integrity verified on read |
| Builder palette items | **implemented**: `PaletteItem { id, label, icon, category, create(key) }` (`DEFAULT_PALETTE`) | pure factories returning contract fragments |

Capabilities, when introduced, are declared by the plugin and granted by the application (e.g. `network`), so a
contract cannot escalate what a plugin may do.
