import type { FormManifest, JsonSchemaObject, UiElement } from '../contracts.js';
import { diag, FormspecError, hasErrors, type Diagnostic } from '../diagnostics.js';
import { isPlainObject } from '../json.js';
import { compileForm, type CompileFormInput } from '../plan/compile.js';
import { toStrictJson } from './json-edit.js';
import { ensureIds } from './ui-tree.js';

/**
 * What the builder edits: the data schema, the UI schema and the manifest metadata. Held immutably — every
 * document is deep-frozen and every edit produces a new document that shares untouched subtrees.
 * The manifest never carries `schema`/`uiSchema` (they are the document's own members).
 */
export interface BuilderDocument {
  readonly schema: JsonSchemaObject;
  readonly uiSchema: UiElement;
  readonly manifest?: Readonly<Partial<FormManifest>>;
}

export interface BuilderDocumentInput {
  schema?: unknown;
  uiSchema?: unknown;
  manifest?: unknown;
}

/** Compile options used for documents (plugin operations, limits, resources, trust). */
export type DocumentCompileOptions = Omit<CompileFormInput, 'schema' | 'uiSchema'>;

export function emptySchema(): JsonSchemaObject {
  return { type: 'object', properties: {} };
}

/**
 * Validates and normalizes document input: strict JSON (no functions), schema object, UI element with a type,
 * ids on every UI element, manifest without `schema`/`uiSchema`. A missing UI schema is generated from the
 * schema (one control per property, as the runtime would). Never throws.
 */
export function normalizeDocument(
  input: BuilderDocumentInput = {},
  options: DocumentCompileOptions = {},
): { doc?: BuilderDocument; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const schemaRes = toStrictJson(input.schema ?? emptySchema(), '#');
  if (schemaRes.error !== undefined) diagnostics.push(diag('INVALID_SCHEMA', `Data schema is not JSON: ${schemaRes.error}`));
  else if (!isPlainObject(schemaRes.value))
    diagnostics.push(diag('INVALID_SCHEMA', 'The builder edits object schemas: "schema" must be an object'));

  let ui: unknown;
  if (input.uiSchema === undefined) {
    const schema = schemaRes.value;
    const hasProps = isPlainObject(schema) && isPlainObject(schema['properties']) && Object.keys(schema['properties']).length > 0;
    ui = hasProps && !hasErrors(diagnostics) ? compileForm({ ...options, schema }).uiSchema : { type: 'VerticalLayout', elements: [] };
  } else {
    ui = input.uiSchema;
  }
  const uiRes = toStrictJson(ui, 'uiSchema');
  if (uiRes.error !== undefined) diagnostics.push(diag('INVALID_UI_SCHEMA', `UI schema is not JSON: ${uiRes.error}`));
  else if (!isPlainObject(uiRes.value) || typeof uiRes.value['type'] !== 'string') {
    diagnostics.push(diag('INVALID_UI_SCHEMA', 'The UI schema must be a UI element object with a "type"'));
  }

  let manifest: Record<string, unknown> | undefined;
  if (input.manifest !== undefined) {
    const res = toStrictJson(input.manifest, 'manifest');
    if (res.error !== undefined) diagnostics.push(diag('INVALID_MANIFEST', `Manifest is not JSON: ${res.error}`));
    else if (!isPlainObject(res.value)) diagnostics.push(diag('INVALID_MANIFEST', 'The manifest must be an object'));
    else {
      manifest = {};
      for (const k of Object.keys(res.value)) if (k !== 'schema' && k !== 'uiSchema') manifest[k] = res.value[k];
      Object.freeze(manifest);
    }
  }
  if (hasErrors(diagnostics)) return { diagnostics };
  const doc: BuilderDocument = {
    schema: schemaRes.value as JsonSchemaObject,
    uiSchema: ensureIds(uiRes.value as unknown as UiElement),
    ...(manifest ? { manifest: manifest as Partial<FormManifest> } : {}),
  };
  return { doc: Object.freeze(doc), diagnostics };
}

/**
 * Creates a document. Without input: an empty object schema and an empty vertical layout. Throws
 * `FormspecError` on input that is not a valid document (use `parseDocument` for untrusted text).
 */
export function createDocument(input?: BuilderDocumentInput, options?: DocumentCompileOptions): BuilderDocument {
  const res = normalizeDocument(input, options);
  if (!res.doc) {
    const first = res.diagnostics.find((d) => d.severity === 'error')!;
    throw new FormspecError(first.code, first.message, first.at);
  }
  return res.doc;
}

/**
 * Deterministic pretty JSON (`{ schema, uiSchema, manifest? }`, two-space indent). Member order is kept as
 * authored — property order is meaningful for forms — so equal documents serialize identically.
 */
export function serializeDocument(doc: BuilderDocument): string {
  const out: Record<string, unknown> = { schema: doc.schema, uiSchema: doc.uiSchema };
  if (doc.manifest !== undefined) out['manifest'] = doc.manifest;
  return JSON.stringify(out, null, 2);
}

/**
 * Parses document text (code mode / import). Accepts `{ schema, uiSchema?, manifest? }` and a `FormManifest`
 * (`{ formspec: '1', schema, uiSchema?, …metadata }`). Returns the document when its shape is valid, together
 * with every diagnostic — shape problems and the compile diagnostics of the form. Never throws.
 */
export function parseDocument(text: string, options: DocumentCompileOptions = {}): { doc?: BuilderDocument; diagnostics: Diagnostic[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { diagnostics: [diag('INVALID_SCHEMA', `Invalid JSON: ${(e as Error).message}`)] };
  }
  if (!isPlainObject(raw)) return { diagnostics: [diag('INVALID_SCHEMA', 'A document must be a JSON object')] };
  if (!('schema' in raw)) {
    return { diagnostics: [diag('INVALID_SCHEMA', 'A document needs a "schema" member ({ schema, uiSchema?, manifest? })')] };
  }
  const diagnostics: Diagnostic[] = [];
  let input: BuilderDocumentInput;
  if (raw['formspec'] !== undefined) {
    const manifest: Record<string, unknown> = {};
    for (const k of Object.keys(raw)) if (k !== 'schema' && k !== 'uiSchema') manifest[k] = raw[k];
    input = { schema: raw['schema'], uiSchema: raw['uiSchema'], manifest };
  } else {
    for (const k of Object.keys(raw)) {
      if (k !== 'schema' && k !== 'uiSchema' && k !== 'manifest') {
        diagnostics.push(diag('INVALID_SCHEMA', `Unknown document member "${k}" is ignored`, `/${k}`, 'warning'));
      }
    }
    input = { schema: raw['schema'], uiSchema: raw['uiSchema'], manifest: raw['manifest'] };
  }
  const res = normalizeDocument(input, options);
  diagnostics.push(...res.diagnostics);
  if (!res.doc) return { diagnostics };
  diagnostics.push(...compileDocument(res.doc, options).diagnostics);
  return { doc: res.doc, diagnostics };
}

export function compileDocument(doc: BuilderDocument, options: DocumentCompileOptions = {}): ReturnType<typeof compileForm> {
  return compileForm({ ...options, schema: doc.schema, uiSchema: doc.uiSchema });
}
