import { isPlainObject, type JsonValue } from '../json.js';
import type { PlanNode } from '../plan/types.js';
import { formatPointer } from '../pointer.js';
import type { FormSession } from './session.js';

/**
 * Turns canonical (sparse) session data into a payload. Canonical data is never modified.
 *
 * `empty` decides how declared-but-missing locations appear:
 * - `omit` (default): left out, the canonical sparse shape.
 * - `null`: `null`, only where the schema type allows `null` (or declares no type); otherwise left out.
 * - `default`: the schema `default`, where one is declared.
 * - `schema`: a complete shape — `default` if declared, else `null` if allowed, else `{}` / `[]` for objects and
 *   arrays (recursively); scalars without a valid empty value are left out.
 */
export interface OutputOptions {
  empty?: 'omit' | 'null' | 'default' | 'schema';
  /** `policy` (default) applies each control's `hiddenValues`; `keep` / `exclude` override every control. */
  hidden?: 'policy' | 'keep' | 'exclude';
  computed?: 'include' | 'exclude';
  /** Properties present in the data but not declared by the schema. Default `keep`. */
  additional?: 'keep' | 'drop';
}

function nullable(node: PlanNode): boolean {
  return node.types.length === 0 || node.types.includes('null');
}

export function buildOutput(session: FormSession, options: OutputOptions): JsonValue | undefined {
  const plan = session.plan;
  const empty = options.empty ?? 'omit';
  const excluded =
    options.hidden === 'keep' ? new Set<string>() : options.hidden === 'exclude' ? hiddenPointers(session) : session.excludedPointers();
  const dropComputed = options.computed === 'exclude';
  const dropAdditional = options.additional === 'drop';

  const fill = (node: PlanNode, tokens: string[]): JsonValue | undefined => {
    if (empty === 'omit') return undefined;
    if (empty === 'null') return nullable(node) ? null : undefined;
    if (node.defaultValue !== undefined) return node.defaultValue;
    if (empty === 'default') return undefined;
    if (nullable(node) && node.kind !== 'object' && node.kind !== 'array') return null;
    if (node.kind === 'object') return emit(node.id, undefined, tokens, true) ?? {};
    if (node.kind === 'array') return [];
    return nullable(node) ? null : undefined;
  };

  const emit = (id: number, value: unknown, tokens: string[], synthesize = false): JsonValue | undefined => {
    const node = plan.nodes[id];
    if (excluded.has(formatPointer(tokens))) return undefined;
    if (dropComputed && node.computed !== undefined) return undefined;
    if (node.kind === 'object' || (node.kind === 'any' && isPlainObject(value))) {
      if (value !== undefined && !isPlainObject(value)) return value as JsonValue;
      if (value === undefined && !synthesize) return undefined;
      const src = (value ?? {}) as Record<string, unknown>;
      const out: Record<string, JsonValue> = {};
      for (const [key, child] of node.children) {
        const childTokens = [...tokens, key];
        const v = Object.hasOwn(src, key)
          ? emit(child, src[key], childTokens)
          : excluded.has(formatPointer(childTokens))
            ? undefined
            : fill(plan.nodes[child], childTokens);
        if (v !== undefined) out[key] = v;
      }
      for (const key of Object.keys(src)) {
        if (node.children.has(key)) continue;
        if (node.wildcardChild !== undefined) {
          const v = emit(node.wildcardChild, src[key], [...tokens, key]);
          if (v !== undefined) out[key] = v;
        } else if (!dropAdditional) {
          out[key] = src[key] as JsonValue;
        }
      }
      return out;
    }
    if (node.kind === 'array' || (node.kind === 'any' && Array.isArray(value))) {
      if (!Array.isArray(value)) return value as JsonValue | undefined;
      return value.map((item, i) => {
        const child = node.prefixItems[i] ?? node.wildcardChild;
        return child === undefined ? (item as JsonValue) : (emit(child, item, [...tokens, String(i)]) ?? null);
      });
    }
    return value as JsonValue | undefined;
  };

  const root = session.data;
  if (root === undefined) return fill(plan.nodes[0], []);
  return emit(0, root, []);
}

function hiddenPointers(session: FormSession): Set<string> {
  const out = new Set<string>();
  for (const [nodeId] of session.plan.controlsByNode) {
    for (const tokens of session.instancesOf(nodeId)) {
      const pointer = formatPointer(tokens);
      if (!session.field(pointer).visible) out.add(pointer);
    }
  }
  return out;
}
