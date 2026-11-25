import type { Expr } from './expr/ast.js';
import type { JsonValue } from './json.js';

export const JSON_SCHEMA_2020_12 = 'https://json-schema.org/draft/2020-12/schema';

export type JsonType = 'null' | 'boolean' | 'object' | 'array' | 'number' | 'integer' | 'string';

/**
 * JSON Schema 2020-12 (data schema). Standard keywords keep their standard meaning. formspec adds only
 * `x-*` keywords, which validators ignore as unknown annotations:
 *
 * - `x-computed`: an expression whose result is the value of this location (implies read-only).
 * - `x-rules`: cross-field assertions that produce validation errors (see `DataRule`).
 * - any other `x-*` key: free annotation, selectable with `{ "where": … }` in expressions.
 */
export interface JsonSchemaObject {
  $schema?: string;
  $id?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  $anchor?: string;
  $dynamicRef?: string;
  $dynamicAnchor?: string;
  $comment?: string;
  type?: JsonType | JsonType[];
  title?: string;
  description?: string;
  default?: JsonValue;
  examples?: JsonValue[];
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  enum?: JsonValue[];
  const?: JsonValue;
  format?: string;
  properties?: Record<string, JsonSchema>;
  patternProperties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema;
  unevaluatedProperties?: JsonSchema;
  propertyNames?: JsonSchema;
  required?: string[];
  dependentRequired?: Record<string, string[]>;
  dependentSchemas?: Record<string, JsonSchema>;
  minProperties?: number;
  maxProperties?: number;
  if?: JsonSchema;
  then?: JsonSchema;
  else?: JsonSchema;
  allOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  not?: JsonSchema;
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  contains?: JsonSchema;
  minContains?: number;
  maxContains?: number;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  unevaluatedItems?: JsonSchema;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  'x-computed'?: Expr;
  'x-rules'?: DataRule[];
  'x-checks'?: DataCheck[];
  [extension: `x-${string}`]: unknown;
}

export type JsonSchema = boolean | JsonSchemaObject;

/**
 * Cross-field assertion attached to an object schema. When `assert` evaluates falsy the session reports a
 * validation error with keyword `x-rules` at `path` (relative JSON Pointer from the object, default `0`).
 * Rules add to JSON Schema validation; they never relax it. Servers must evaluate them too.
 */
export interface DataRule {
  id: string;
  assert: Expr;
  message: string;
  path?: string;
  /** Only evaluate when this expression is truthy. */
  when?: Expr;
}

/**
 * Asynchronous check (e.g. "is this email still available?") attached to an object schema. The contract names the
 * check and passes arguments as expressions; the implementation is a plugin the application registers
 * (`FormspecPlugin.checks`). Checks never run per keystroke: `session.runChecks()` / `validateAsync()` run them on
 * demand, results are cached by argument values, and a failing or erroring check reports an `x-checks` issue at
 * `path` (relative JSON Pointer from the object, default `0`).
 */
export interface DataCheck {
  id: string;
  /** Registered check name (`FormspecPlugin.checks` key). */
  use: string;
  args?: Expr[];
  /** Message when the check returns `false` (a returned string replaces it). */
  message: string;
  path?: string;
  /** Only run when this expression is truthy. */
  when?: Expr;
  /** Abort and report after this many milliseconds. Default 10000. */
  timeoutMs?: number;
  /** What a thrown error or timeout means. Default `fail` (never silently valid). */
  onError?: 'fail' | 'pass';
}

// ── UI schema (JSON Forms-compatible vocabulary + versioned formspec extensions) ────────────────

export type RuleEffect = 'SHOW' | 'HIDE' | 'ENABLE' | 'DISABLE' | 'READONLY' | 'WRITABLE';

/** JSON Forms schema-based condition: the value at `scope` is validated against `schema`. */
export interface SchemaCondition {
  scope: string;
  schema: JsonSchema;
  /** formspec default: `true` (JSON Forms default is `false`, which makes `undefined` pass most schemas). */
  failWhenUndefined?: boolean;
}

export interface ExprCondition {
  expr: Expr;
}

export interface CompositeCondition {
  type: 'AND' | 'OR';
  conditions: Condition[];
}

export type Condition = SchemaCondition | ExprCondition | CompositeCondition;

export interface UiRule {
  effect: RuleEffect;
  condition: Condition;
}

/** Hidden-value policy for a control: keep the value, clear it when hidden, or keep it but leave it out of the output. */
export type HiddenValuePolicy = 'keep' | 'clear' | 'exclude';

export interface UiOptions {
  /** Semantic widget id, resolved by the adapter's widget registry (e.g. `radio`, `textarea`, `toggle`). */
  widget?: string;
  layout?: 'vertical' | 'horizontal';
  tone?: 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'danger';
  placeholder?: string;
  help?: string;
  hiddenValues?: HiddenValuePolicy;
  /** UI schema for each array item (array controls). */
  detail?: UiElement;
  /** Categorization presentation. `stepper` is also what the walk/wizard mode uses. */
  variant?: 'tabs' | 'stepper' | 'accordion' | 'sections';
  icon?: string;
  /** Walk ordering hint: lower first. */
  priority?: number;
  [option: string]: unknown;
}

interface UiBase {
  /** Optional stable id for builders and diffing. Generated from position when absent. */
  id?: string;
  rule?: UiRule;
  /** formspec extension: several rules on one element (JSON Forms allows one). */
  rules?: UiRule[];
  options?: UiOptions;
  /** i18n key prefix for this element's texts. */
  i18n?: string;
}

export interface UiControl extends UiBase {
  type: 'Control';
  /** JSON Forms scope: a schema pointer, `#/properties/a/properties/b`. Data pointers (`/a/b`) are accepted too. */
  scope: string;
  label?: string | boolean | { text?: string; show?: boolean };
}

export interface UiLayout extends UiBase {
  type: 'VerticalLayout' | 'HorizontalLayout';
  elements: UiElement[];
}

export interface UiGroup extends UiBase {
  type: 'Group';
  label?: string;
  elements: UiElement[];
}

export interface UiCategory extends UiBase {
  type: 'Category';
  label: string;
  elements: UiElement[];
}

export interface UiCategorization extends UiBase {
  type: 'Categorization';
  label?: string;
  elements: (UiCategory | UiCategorization)[];
}

export interface UiLabel extends UiBase {
  type: 'Label';
  text: string;
}

export type UiElement = UiControl | UiLayout | UiGroup | UiCategory | UiCategorization | UiLabel;
export type UiSchema = UiElement;

// ── Manifest ───────────────────────────────────────────────────────────────────────────────────

export type ContractStatus = 'draft' | 'published' | 'deprecated';

export interface PluginRequirement {
  name: string;
  version: string;
  /** A form that requires a plugin refuses to open without it; optional plugins degrade with diagnostics. */
  required: boolean;
}

/**
 * Identifies one immutable version of a form contract. `version` is the form's semantic version and has
 * nothing to do with the JSON Schema dialect (`$schema`).
 */
export interface FormManifest {
  formspec: '1';
  id: string;
  version: string;
  status?: ContractStatus;
  title?: string;
  description?: string;
  schema: JsonSchema;
  uiSchema?: UiSchema;
  /** Version of the formspec extension vocabulary the contract uses (`x-computed`, `x-rules`, UI extensions). */
  extensions?: string;
  engine?: { formspec?: string };
  plugins?: PluginRequirement[];
  /** Locale → message catalog. Keys are UI schema i18n keys or `<pointer>.label` style keys. */
  locales?: Record<string, Record<string, string>>;
  capabilities?: string[];
  /** Backend operation identifiers, typically OpenAPI `operationId`s. */
  operations?: Record<string, string>;
  /** Version this contract was migrated from, with the declared operations. */
  migratesFrom?: { version: string; operations: MigrationOperation[] };
  /** Filled by `publishContract`: SHA-256 over the canonical serialization of the contract minus this field. */
  integrity?: { algorithm: 'sha-256'; digest: string };
}

export type MigrationOperation =
  | { op: 'rename'; from: string; to: string }
  | { op: 'remove'; path: string }
  | { op: 'add'; path: string; value?: JsonValue }
  | { op: 'convert'; path: string; to: JsonType; mode?: 'strict' | 'lenient' }
  | { op: 'move'; from: string; to: string };
