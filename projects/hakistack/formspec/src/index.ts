export * from './contracts.js';
export { FormspecError, diag, hasErrors, type Diagnostic, type DiagnosticCode, type DiagnosticSeverity } from './diagnostics.js';
export { DEFAULT_LIMITS, resolveLimits, type FormspecLimits } from './limits.js';
export { canonicalStringify, jsonEqual, type JsonObject, type JsonPrimitive, type JsonValue } from './json.js';
export { formatPointer, parsePointer, type Pointer } from './pointer.js';

export { compileExpr, type AggregateOp, type CaseBranch, type CompareOp, type CompiledExpr, type Expr, type Selector } from './expr/ast.js';
export { compareValues, evaluate, roundHalfAway, truthy, type EvalScope, type PluginOperation } from './expr/evaluate.js';

export { compileForm, matchesWhere, type CompileFormInput } from './plan/compile.js';
export { generateUi, humanize, scopeToTokens } from './plan/ui.js';
export { WILDCARD } from './plan/types.js';
export type {
  ConditionalRequired,
  Derivation,
  DerivationKind,
  FormPlan,
  NodeKind,
  PlanNode,
  PlanUiElement,
  PlanUiRule,
} from './plan/types.js';

export { checkPatterns, isSuspiciousPattern } from './security.js';

export { cfworkerValidator } from './validation/cfworker.js';
export type {
  CompiledSchemaValidator,
  FormatPolicy,
  IssueSource,
  SchemaValidatorFactory,
  SchemaValidatorInput,
  ValidationIssue,
  ValidationResult,
} from './validation/types.js';

export {
  FormSession,
  type AsyncCheck,
  type CheckOptions,
  type CheckStatus,
  type EngineInfo,
  type EngineMode,
  type FieldState,
  type FormSnapshot,
  type FormspecPlugin,
  type SessionChange,
  type SessionOptions,
  type Transaction,
  type WriteOptions,
  type WriteResult,
} from './session/session.js';
export type { OutputOptions } from './session/output.js';

export { createFormSession, createFormSessionSync, type CreateSessionOptions, type FormDefinition } from './engine/create.js';

export {
  createWidgetRegistry,
  DEFAULT_WIDGETS,
  optionsOf,
  type OptionItem,
  type WidgetRegistration,
  type WidgetRegistry,
  type WidgetResolution,
  type WidgetTester,
} from './render/widgets.js';
export {
  renderElement,
  renderTree,
  type ArrayItemRender,
  type ArrayRender,
  type CategorizationRender,
  type CategoryRender,
  type ControlRender,
  type InvalidRender,
  type LabelRender,
  type LayoutRender,
  type RenderNode,
  type RenderOptions,
  type RenderResult,
} from './render/tree.js';
export {
  controlPointer,
  createWalk,
  FormWalk,
  REVIEW_STEP,
  type StepStatus,
  type SummaryItem,
  type WalkOptions,
  type WalkState,
  type WalkStep,
} from './walk/walk.js';

export * from './versioning/index.js';

export * from './builder/index.js';
export { checkSchemaShape } from './plan/schema-shape.js';
