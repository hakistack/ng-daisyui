/**
 * Resource limits applied to untrusted schemas, UI schemas, expressions and data. Every limit is checked
 * at compile time (or on write, for data) and reported as a `LIMIT_EXCEEDED` diagnostic.
 */
export interface FormspecLimits {
  /** Maximum nesting depth of the data schema after `$ref` expansion. */
  maxSchemaDepth: number;
  /** Maximum number of plan nodes (schema locations) a form may compile to. */
  maxPlanNodes: number;
  /** Maximum `$ref` hops followed while resolving one location. */
  maxRefDepth: number;
  /** Maximum nodes in a single expression tree. */
  maxExpressionNodes: number;
  /** Maximum nesting depth of a single expression. */
  maxExpressionDepth: number;
  /** Maximum length of a `pattern` / `patternProperties` regular expression source. */
  maxPatternLength: number;
  /** Maximum items in any array value accepted by the session. */
  maxArrayItems: number;
  /** Maximum nesting depth of data values. */
  maxDataDepth: number;
  /** Maximum UI schema elements. */
  maxUiElements: number;
}

export const DEFAULT_LIMITS: Readonly<FormspecLimits> = Object.freeze({
  maxSchemaDepth: 32,
  maxPlanNodes: 20_000,
  maxRefDepth: 32,
  maxExpressionNodes: 2_000,
  maxExpressionDepth: 32,
  maxPatternLength: 1_000,
  maxArrayItems: 10_000,
  maxDataDepth: 64,
  maxUiElements: 20_000,
});

export function resolveLimits(partial?: Partial<FormspecLimits>): Readonly<FormspecLimits> {
  return partial ? Object.freeze({ ...DEFAULT_LIMITS, ...partial }) : DEFAULT_LIMITS;
}
