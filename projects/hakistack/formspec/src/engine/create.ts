import type { JsonSchema, UiSchema } from '../contracts.js';
import { FormspecError } from '../diagnostics.js';
import type { FormspecLimits } from '../limits.js';
import { compileForm } from '../plan/compile.js';
import type { FormPlan } from '../plan/types.js';
import { FormSession, type EngineInfo, type EngineMode, type FormspecPlugin, type SessionOptions } from '../session/session.js';

export interface FormDefinition {
  schema: JsonSchema | unknown;
  uiSchema?: UiSchema | unknown;
  resources?: Record<string, unknown>;
  limits?: Partial<FormspecLimits>;
}

export interface CreateSessionOptions extends Omit<SessionOptions, 'engine'> {
  engine?: EngineMode;
}

/** Engines this build can run. The Rust/WASM kernel registers itself here once its loader is imported. */
export interface WasmKernelLoader {
  load(): Promise<void>;
  supports(plan: FormPlan): { ok: true } | { ok: false; reason: string };
}

let wasmLoader: WasmKernelLoader | null = null;

/** @internal Used by the optional `@hakistack/formspec/wasm` entry point. */
export function registerWasmKernel(loader: WasmKernelLoader | null): void {
  wasmLoader = loader;
}

function planOf(input: FormPlan | FormDefinition, plugins: readonly FormspecPlugin[] | undefined): FormPlan {
  if ('nodes' in input && 'derivations' in input) return input;
  const def = input as FormDefinition;
  return compileForm({
    schema: def.schema,
    uiSchema: def.uiSchema,
    resources: def.resources,
    limits: def.limits,
    pluginOps: (plugins ?? []).flatMap((p) => Object.keys(p.operations ?? {})),
    pluginChecks: (plugins ?? []).flatMap((p) => Object.keys(p.checks ?? {})),
  });
}

async function resolveEngine(requested: EngineMode, plan: FormPlan): Promise<EngineInfo> {
  if (requested === 'typescript') return { mode: 'typescript', requested, reason: 'Requested' };
  if (!wasmLoader) {
    if (requested === 'wasm') throw new FormspecError('ENGINE_UNAVAILABLE', 'The Rust/WASM kernel is not part of this build');
    return { mode: 'typescript', requested, reason: 'The Rust/WASM kernel is not part of this build' };
  }
  const support = wasmLoader.supports(plan);
  if (!support.ok) {
    if (requested === 'wasm') throw new FormspecError('ENGINE_UNAVAILABLE', support.reason);
    return { mode: 'typescript', requested, reason: support.reason };
  }
  try {
    await wasmLoader.load();
  } catch (e) {
    if (requested === 'wasm') throw new FormspecError('ENGINE_UNAVAILABLE', `WASM failed to load: ${(e as Error).message}`);
    return { mode: 'typescript', requested, reason: `WASM failed to load: ${(e as Error).message}` };
  }
  return { mode: 'wasm', requested, reason: 'Requested' };
}

/**
 * Opens a session. The engine is chosen once, here; a running session never changes engine. With `auto`, the
 * reason for the choice is in `session.engine.reason`. A form with compile errors throws a `FormspecError`.
 */
export async function createFormSession(input: FormPlan | FormDefinition, options: CreateSessionOptions = {}): Promise<FormSession> {
  const plan = planOf(input, options.plugins);
  const engine = await resolveEngine(options.engine ?? 'auto', plan);
  return new FormSession(plan, { ...options, engine });
}

/** Synchronous variant, always on the TypeScript engine. For SSR, Node services and tests. */
export function createFormSessionSync(input: FormPlan | FormDefinition, options: Omit<CreateSessionOptions, 'engine'> = {}): FormSession {
  const plan = planOf(input, options.plugins);
  return new FormSession(plan, { ...options, engine: { mode: 'typescript', requested: 'typescript', reason: 'Synchronous session' } });
}
