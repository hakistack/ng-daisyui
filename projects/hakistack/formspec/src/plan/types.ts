import type { Diagnostic } from '../diagnostics.js';
import type {
  DataRule,
  HiddenValuePolicy,
  JsonSchema,
  JsonSchemaObject,
  JsonType,
  RuleEffect,
  UiElement,
  UiOptions,
} from '../contracts.js';
import type { CompiledExpr } from '../expr/ast.js';
import type { JsonValue } from '../json.js';
import type { FormspecLimits } from '../limits.js';

/** Template token standing for "any array index / any additional property key". */
export const WILDCARD = '*';

export type NodeKind = 'object' | 'array' | 'scalar' | 'any';

/** One data location of the form, in template form (`/items/*\/qty`). Built once per schema. */
export interface PlanNode {
  readonly id: number;
  readonly template: readonly string[];
  readonly pointer: string;
  readonly schemaPath: string;
  readonly parent: number;
  readonly key: string;
  readonly depth: number;
  readonly kind: NodeKind;
  readonly types: readonly JsonType[];
  /** First-wins merge of every unconditional source schema (base, `$ref` targets, `allOf` members). */
  readonly schema: Readonly<JsonSchemaObject>;
  /** Every source schema, conditional ones (then/else/anyOf/oneOf/dependentSchemas) included. */
  readonly sources: readonly JsonSchema[];
  readonly title?: string;
  readonly description?: string;
  readonly defaultValue?: JsonValue;
  readonly enumValues?: readonly JsonValue[];
  readonly constValue?: JsonValue;
  readonly format?: string;
  readonly readOnly: boolean;
  /** Listed in the parent's unconditional `required`. */
  readonly requiredStatic: boolean;
  /** Only present under a conditional branch of the parent (then/else/anyOf/oneOf/dependentSchemas). */
  readonly conditional: boolean;
  readonly computed?: number;
  readonly children: ReadonlyMap<string, number>;
  /** Template for array items or additional properties. */
  readonly wildcardChild?: number;
  readonly prefixItems: readonly number[];
  /** Additional-property keys must match one of these (`patternProperties`), when set and no `additionalProperties`. */
  readonly keyPatterns: readonly string[];
  /** Set when a recursive schema was cut here; locating data below it continues at this ancestor template. */
  readonly recursiveOf?: number;
  /** Number of wildcard tokens in `template`. */
  readonly wildcards: number;
  readonly conditionalRequired: readonly ConditionalRequired[];
  readonly dataRules: readonly number[];
}

/** Requirement that holds only in some states of the object (`if/then/else`, `dependentRequired`, `dependentSchemas`). */
export type ConditionalRequired =
  | { readonly kind: 'if'; readonly ifPath: string; readonly thenRequired: readonly string[]; readonly elseRequired: readonly string[] }
  | { readonly kind: 'dependent'; readonly property: string; readonly required: readonly string[] };

export type DerivationKind = 'computed' | 'assert' | 'ui-expr' | 'ui-schema' | 'required' | 'check';

export interface DepEdge {
  readonly node: number;
  /** Leading wildcards of the dependency shared with the owner instance (row binding). */
  readonly shared: number;
}

/** Something derived from data: a computed value, a data rule, a UI rule condition, conditional requirements. */
export interface Derivation {
  readonly id: number;
  readonly kind: DerivationKind;
  /** Plan node whose instances host the derivation (the expression base for relative pointers). */
  readonly owner: number;
  readonly deps: readonly DepEdge[];
  readonly expr?: CompiledExpr;
  /** Topological rank. Computed values form a DAG; every other kind is a sink ranked after them. */
  readonly rank: number;
  readonly at: string;
  readonly rule?: DataRule & { readonly whenExpr?: CompiledExpr; readonly path: string };
  readonly check?: {
    readonly id: string;
    readonly use: string;
    readonly message: string;
    readonly path: string;
    readonly timeoutMs: number;
    readonly onError: 'fail' | 'pass';
    readonly args: readonly CompiledExpr[];
    readonly whenExpr?: CompiledExpr;
  };
  readonly ui?: {
    readonly scopeNode: number;
    readonly scopeTokens: readonly string[];
    readonly schema: JsonSchema;
    readonly failWhenUndefined: boolean;
  };
  readonly required?: ConditionalRequired;
  /** Disabled because of a compile error (cycle, invalid expression); evaluates to `null` with a diagnostic. */
  readonly broken: boolean;
}

export interface PlanUiCondition {
  readonly kind: 'derivation' | 'and' | 'or';
  readonly derivation?: number;
  readonly children?: readonly PlanUiCondition[];
}

export interface PlanUiRule {
  readonly effect: RuleEffect;
  readonly condition: PlanUiCondition;
}

/** Normalized UI element with resolved scopes and compiled rules. */
export interface PlanUiElement {
  readonly id: string;
  readonly type: UiElement['type'];
  readonly source: Readonly<UiElement>;
  readonly label?: string;
  readonly showLabel: boolean;
  readonly text?: string;
  readonly options: Readonly<UiOptions>;
  /** Data template node of a Control. */
  readonly node?: number;
  /** Template node providing the data context (root, or the array item for `detail` layouts). */
  readonly context: number;
  readonly rules: readonly PlanUiRule[];
  readonly elements: readonly PlanUiElement[];
  readonly detail?: PlanUiElement;
  readonly hiddenValues: HiddenValuePolicy;
}

export interface FormPlan {
  readonly schema: JsonSchema;
  readonly uiSchema: Readonly<UiElement>;
  readonly uiGenerated: boolean;
  readonly nodes: readonly PlanNode[];
  readonly derivations: readonly Derivation[];
  /** Derivation ids sorted by rank (stable). */
  readonly order: readonly number[];
  readonly ui: PlanUiElement;
  /** Template node id → controls bound to it. */
  readonly controlsByNode: ReadonlyMap<number, readonly PlanUiElement[]>;
  /** Template node id → derivations depending on it, on an ancestor or on a descendant. */
  readonly dependents: ReadonlyMap<number, readonly DependentRef[]>;
  readonly byPointer: ReadonlyMap<string, number>;
  readonly diagnostics: readonly Diagnostic[];
  readonly limits: Readonly<FormspecLimits>;
  readonly pluginOps: readonly string[];
  /** Async check names the plan uses (`x-checks[].use`); sessions refuse to open without them. */
  readonly pluginChecks: readonly string[];
  readonly resources: Readonly<Record<string, JsonSchema>>;
  /** Canonical-serialization hash of schema + UI schema (cache key, not a security digest). */
  readonly hash: string;
}

export interface DependentRef {
  readonly derivation: number;
  /** Bindings of the changed location usable to restrict the derivation's owner instances. */
  readonly shared: number;
}
