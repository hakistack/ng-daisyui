import { dereference, format as cfFormats, validate, type OutputUnit, type Schema } from '@cfworker/json-schema';

import type { JsonSchema } from '../contracts.js';
import { isPlainObject } from '../json.js';
import { DEFAULT_BASE_URI, forEachSubschema } from '../plan/schema-index.js';
import type { CompiledSchemaValidator, FormatPolicy, SchemaValidatorFactory, SchemaValidatorInput, ValidationIssue } from './types.js';

const DRAFT = '2020-12';

/**
 * Drops wrapper errors whose failure is fully explained by a deeper error. cfworker reports a failed `then` /
 * `else` at the sibling `if` location, so those count as wrappers of `…/then/…` and `…/else/…` errors too.
 */
function dropWrappers(units: readonly OutputUnit[]): OutputUnit[] {
  const prefixesOf = (u: OutputUnit): string[] => {
    const own = [u.keywordLocation + '/'];
    if (u.keyword !== 'if') return own;
    const base = u.keywordLocation.slice(0, -'/if'.length);
    return [...own, `${base}/then/`, `${base}/else/`];
  };
  return units.filter((u) => {
    const prefixes = prefixesOf(u);
    return !units.some((o) => o !== u && prefixes.some((p) => o.keywordLocation.startsWith(p)));
  });
}

function decodeLocation(location: string): string[] {
  const body = location.startsWith('#') ? location.slice(1) : location;
  if (body === '') return [];
  return body
    .slice(1)
    .split('/')
    .map((t) => decodeURIComponent(t).replace(/~1/g, '/').replace(/~0/g, '~'));
}

function toPointer(tokens: readonly string[]): string {
  return tokens.map((t) => '/' + t.replace(/~/g, '~0').replace(/\//g, '~1')).join('');
}

const REQUIRED_MESSAGE = /required property "(.*)"\.?$/;
const DEPENDENT_MESSAGE = /dependency "(.*)"/;

function toIssue(u: OutputUnit): ValidationIssue {
  const tokens = decodeLocation(u.instanceLocation);
  if (u.keyword === 'required' || u.keyword === 'dependentRequired') {
    const m = REQUIRED_MESSAGE.exec(u.error) ?? (u.keyword === 'dependentRequired' ? DEPENDENT_MESSAGE.exec(u.error) : null);
    if (m) tokens.push(m[1]);
  }
  return { pointer: toPointer(tokens), keyword: u.keyword, message: u.error, schemaPath: u.keywordLocation, source: 'schema' };
}

/** Mutable copy for cfworker (its `dereference` writes `__absolute_*` markers into schemas), formats stripped per policy. */
function prepare(schema: JsonSchema, assert: ReadonlySet<string> | null): Schema | boolean {
  const copy = JSON.parse(JSON.stringify(schema)) as Schema | boolean;
  const visit = (s: Schema | boolean) => {
    if (typeof s === 'boolean') return;
    if (typeof s.format === 'string' && !(assert?.has(s.format) ?? false)) delete s.format;
    forEachSubschema(s as never, (sub) => visit(sub as Schema | boolean));
  };
  visit(copy);
  return copy;
}

function assertedFormats(policy: FormatPolicy): ReadonlySet<string> | null {
  if (policy.mode === 'annotation') return null;
  const supported = Object.keys(cfFormats);
  return new Set(policy.formats ? policy.formats.filter((f) => supported.includes(f)) : supported);
}

function getAtLocation(root: unknown, resources: Record<string, unknown>, path: string): unknown {
  const hash = path.indexOf('#');
  const uri = path.slice(0, hash);
  let cur: unknown = uri ? resources[uri] : root;
  for (const t of decodeLocation(path.slice(hash))) {
    cur = Array.isArray(cur) ? cur[Number(t)] : isPlainObject(cur) ? cur[t] : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** Default adapter: `@cfworker/json-schema` (MIT, no code generation, works under strict CSP). */
export const cfworkerValidator: SchemaValidatorFactory = {
  id: 'cfworker',
  formats: Object.keys(cfFormats),
  compile(input: SchemaValidatorInput): CompiledSchemaValidator {
    const asserted = assertedFormats(input.formats);
    const root = prepare(input.schema, asserted);
    const lookup = dereference(root, Object.create(null), new URL(DEFAULT_BASE_URI) as never);
    const resources: Record<string, unknown> = {};
    for (const [uri, res] of Object.entries(input.resources)) {
      const prepared = prepare(res, asserted);
      resources[uri] = prepared;
      dereference(prepared, lookup, new URL(uri, DEFAULT_BASE_URI) as never);
    }
    const standalone = new WeakMap<object, Schema | boolean>();
    let conditionCount = 0;
    const prepared = (schema: JsonSchema): Schema | boolean => {
      if (typeof schema === 'boolean') return schema;
      let p = standalone.get(schema);
      if (!p) {
        p = prepare(schema, asserted);
        dereference(p, lookup, new URL(`condition-${++conditionCount}.json`, DEFAULT_BASE_URI) as never);
        standalone.set(schema, p);
      }
      return p;
    };
    return {
      validate(instance) {
        const res = validate(instance, root, DRAFT, lookup, false);
        return res.valid ? [] : dropWrappers(res.errors).map(toIssue);
      },
      testAt(path, instance) {
        const sub = getAtLocation(root, resources, path) as Schema | boolean | undefined;
        if (sub === undefined) return false;
        return validate(instance, sub, DRAFT, lookup, true).valid;
      },
      testSchema(schema, instance) {
        return validate(instance, prepared(schema), DRAFT, lookup, true).valid;
      },
    };
  },
};
