# Visual builder design (milestone 5 — implemented)

Core: `src/builder` (`createBuilder`, commands, `findReferences`, `DEFAULT_PALETTE`). UI: `<fs-builder>` in
`@hakistack/formspec-angular/builder`. Inverses are patches computed from the old and new documents, so undo restores
the exact previous document (property order included). Not built yet: a visual expression editor (expressions are
edited as JSON) and a version-diff view in the UI (the diff itself is `diffContracts`).

The builder edits contracts; it is not a separate form technology. It produces the same data schema + UI schema the
runtime consumes, and its live preview **is** a formspec session on the compiled plan.

## Model

- **Document**: `{ schema, uiSchema, manifest }` held immutably. The builder never mutates JSON in place.
- **Stable ids**: every UI element gets an `id` (already supported by the UI schema); schema locations are
  addressed by JSON Pointer, renames go through commands that rewrite references.
- **Commands**: `AddField`, `RemoveField`, `RenameField`, `MoveElement`, `SetKeyword`, `SetRule`, `SetComputed`,
  `WrapInGroup`, `AddStep`, … Each is `apply(doc) → { doc, inverse }`; history = stack of inverses (undo/redo,
  transactions group several commands). Deterministic serialization (canonical key order) for diffs.
- **Diagnostics** after every command: `compileForm` on the new document; errors are shown on the canvas, the
  inspector and in a list.

## Reference safety

The compiled plan already knows every dependency (`Derivation.deps`, selector targets, UI rule scopes). The builder
uses it to:

- show what depends on a field before deleting it, and refuse silent breakage (delete = remove + list of broken
  references, or cascade with an explicit choice);
- rewrite `ref`s, selector paths, rule scopes and `required` entries on rename;
- validate drag/drop (a control can only be dropped where its scope resolves; array-item fields only inside the
  array's detail).

## Single source of truth for visual and code modes

Code mode edits the same document; a parse/compile failure keeps the last valid document and shows diagnostics
— the visual model is regenerated from the document, never maintained in parallel.

## Panels

Palette (types, layouts, templates, plugin palette items) · canvas (drag/drop, multi-select, nesting, responsive
preview) · inspector (data type, constraints, validation, conditions, computed expression builder over the JSON
AST, visibility, appearance, localization, accessibility) · toolbar (save, undo/redo, preview, validate, version,
import/export, publish) · explorers (dependency graph from the plan, validation explorer, version diff).

Rendering: framework-agnostic core (`@hakistack/formspec` builder module: document, commands, history) + Angular UI
package. The command/history core can be built and tested before any UI exists.
