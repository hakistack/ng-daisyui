import type { JsonSchema } from '../contracts.js';

export type IssueSource = 'schema' | 'rule' | 'check' | 'engine';

/** One validation problem, attached to the data location a user can fix. */
export interface ValidationIssue {
  /** Data pointer. For `required` / `dependentRequired` it is the missing property, not its parent. */
  readonly pointer: string;
  readonly keyword: string;
  readonly message: string;
  /** Keyword location as reported by the validator (dynamic path, follows `$ref`). */
  readonly schemaPath: string;
  readonly source: IssueSource;
  readonly ruleId?: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

/**
 * `format` policy. JSON Schema 2020-12 treats `format` as an annotation unless the format-assertion vocabulary
 * is in use; formspec follows that by default and asserts only the formats you list.
 */
export type FormatPolicy = { readonly mode: 'annotation' } | { readonly mode: 'assert'; readonly formats?: readonly string[] };

export interface SchemaValidatorInput {
  readonly schema: JsonSchema;
  readonly resources: Readonly<Record<string, JsonSchema>>;
  readonly formats: FormatPolicy;
}

/** A schema compiled for repeated validation. All methods are synchronous and side-effect free. */
export interface CompiledSchemaValidator {
  validate(instance: unknown): ValidationIssue[];
  /** Validity against the subschema at a document location of the root schema (`#/allOf/0/if`). */
  testAt(path: string, instance: unknown): boolean;
  /** Validity against a standalone schema (UI rule conditions). May use `$ref`s into the root document. */
  testSchema(schema: JsonSchema, instance: unknown): boolean;
}

/**
 * Port for JSON Schema validators. formspec ships one adapter (`cfworkerValidator`); others (Hyperjump for
 * strict compliance, a WASM validator) plug in here without touching the engine.
 */
export interface SchemaValidatorFactory {
  readonly id: string;
  /** Formats this adapter can assert. */
  readonly formats: readonly string[];
  compile(input: SchemaValidatorInput): CompiledSchemaValidator;
}
