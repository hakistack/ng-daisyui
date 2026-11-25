import { diag, type Diagnostic } from '../diagnostics.js';
import { isPlainObject } from '../json.js';
import { escapeToken } from '../pointer.js';

const TYPES = new Set(['null', 'boolean', 'object', 'array', 'number', 'integer', 'string']);
const SCHEMA = [
  'items',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
];
const SCHEMA_ARRAY = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const SCHEMA_MAP = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'];
const NON_NEGATIVE_INT = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minContains', 'maxContains'];
const NUMBER = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'];
const STRING = ['$id', '$ref', '$anchor', '$dynamicRef', '$dynamicAnchor', '$comment', 'pattern', 'format', 'title', 'description'];
const BOOLEAN = ['uniqueItems', 'readOnly', 'writeOnly', 'deprecated'];

/**
 * Structural check of a JSON Schema 2020-12 document (the metaschema's keyword shapes, without its `$dynamicRef`
 * machinery). Runs before anything uses the schema, so a malformed contract is reported, never executed: validators
 * assume well-formed schemas and may throw on, e.g., `"allOf": 2.5`.
 */
export function checkSchemaShape(schema: unknown, path = '#', out: Diagnostic[] = [], depth = 0): Diagnostic[] {
  if (depth > 128) {
    out.push(diag('LIMIT_EXCEEDED', 'Schema nesting exceeds 128', path));
    return out;
  }
  if (typeof schema === 'boolean') return out;
  if (!isPlainObject(schema)) {
    out.push(diag('INVALID_SCHEMA', 'A schema must be an object or a boolean', path));
    return out;
  }
  const at = (k: string) => `${path}/${escapeToken(k)}`;
  const bad = (k: string, what: string) => out.push(diag('INVALID_SCHEMA', `"${k}" must be ${what}`, at(k)));
  for (const k of SCHEMA) if (k in schema) checkSchemaShape(schema[k], at(k), out, depth + 1);
  for (const k of SCHEMA_ARRAY) {
    if (!(k in schema)) continue;
    const v = schema[k];
    if (!Array.isArray(v) || (k !== 'prefixItems' && v.length === 0))
      bad(k, k === 'prefixItems' ? 'an array of schemas' : 'a non-empty array of schemas');
    else v.forEach((sub, i) => checkSchemaShape(sub, `${at(k)}/${i}`, out, depth + 1));
  }
  for (const k of SCHEMA_MAP) {
    if (!(k in schema)) continue;
    const v = schema[k];
    if (!isPlainObject(v)) bad(k, 'an object of schemas');
    else for (const name of Object.keys(v)) checkSchemaShape(v[name], `${at(k)}/${escapeToken(name)}`, out, depth + 1);
  }
  if ('type' in schema) {
    const t = schema['type'];
    const list = Array.isArray(t) ? t : [t];
    if (list.length === 0 || !list.every((x) => typeof x === 'string' && TYPES.has(x)) || new Set(list).size !== list.length) {
      bad('type', `one of ${[...TYPES].join(', ')} or a unique array of them`);
    }
  }
  for (const k of NON_NEGATIVE_INT)
    if (k in schema && !(Number.isInteger(schema[k]) && (schema[k] as number) >= 0)) bad(k, 'a non-negative integer');
  for (const k of NUMBER) if (k in schema && typeof schema[k] !== 'number') bad(k, 'a number');
  if ('multipleOf' in schema && !(typeof schema['multipleOf'] === 'number' && schema['multipleOf'] > 0))
    bad('multipleOf', 'a number greater than 0');
  for (const k of STRING) if (k in schema && typeof schema[k] !== 'string') bad(k, 'a string');
  for (const k of BOOLEAN) if (k in schema && typeof schema[k] !== 'boolean') bad(k, 'a boolean');
  if ('required' in schema) {
    const r = schema['required'];
    if (!Array.isArray(r) || !r.every((x) => typeof x === 'string') || new Set(r).size !== r.length)
      bad('required', 'an array of unique strings');
  }
  if ('enum' in schema && !Array.isArray(schema['enum'])) bad('enum', 'an array');
  if ('dependentRequired' in schema) {
    const d = schema['dependentRequired'];
    if (!isPlainObject(d) || !Object.values(d).every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) {
      bad('dependentRequired', 'an object of string arrays');
    }
  }
  if ('x-rules' in schema && !Array.isArray(schema['x-rules'])) bad('x-rules', 'an array of rules');
  if ('x-checks' in schema && !Array.isArray(schema['x-checks'])) bad('x-checks', 'an array of checks');
  return out;
}
