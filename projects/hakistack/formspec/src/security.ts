import type { JsonSchema } from './contracts.js';
import { diag, type Diagnostic } from './diagnostics.js';
import { isPlainObject } from './json.js';
import { forEachSubschema } from './plan/schema-index.js';
import { escapeToken } from './pointer.js';

/**
 * Heuristic for catastrophic backtracking in ECMAScript regular expressions: a quantified group whose body
 * itself contains a quantifier or an alternation (`(a+)+`, `(a|ab)*`, `(\w*)+`), or a back-reference. It
 * rejects some safe patterns; that is the intended trade-off for untrusted schemas. A linear-time engine
 * (the Rust/WASM validator) removes the need for this check.
 */
export function isSuspiciousPattern(source: string): boolean {
  if (/\\[1-9]/.test(source)) return true;
  const stack: { hasQuantifier: boolean; hasAlternation: boolean }[] = [];
  let escaped = false;
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === '\\') {
      escaped = true;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === '(') stack.push({ hasQuantifier: false, hasAlternation: false });
    else if (c === '|' && stack.length) stack[stack.length - 1].hasAlternation = true;
    else if (c === ')') {
      const group = stack.pop();
      const next = source[i + 1];
      const quantified = next === '*' || next === '+' || (next === '{' && /^\{\d+,\d*\}/.test(source.slice(i + 1)));
      if (group && quantified && (group.hasQuantifier || group.hasAlternation)) return true;
      if (group && stack.length && (group.hasQuantifier || quantified)) stack[stack.length - 1].hasQuantifier = true;
    } else if ((c === '*' || c === '+' || c === '?' || c === '{') && stack.length) {
      stack[stack.length - 1].hasQuantifier = true;
    }
  }
  return false;
}

export interface PatternPolicy {
  maxPatternLength: number;
  /** Accept patterns flagged by `isSuspiciousPattern` (only for trusted schemas). */
  allowSuspiciousPatterns?: boolean;
}

/** Checks every `pattern` and `patternProperties` key of a schema. */
export function checkPatterns(schema: JsonSchema, policy: PatternPolicy, path = '#'): Diagnostic[] {
  const out: Diagnostic[] = [];
  const check = (source: string, at: string) => {
    if (source.length > policy.maxPatternLength) {
      out.push(diag('LIMIT_EXCEEDED', `Pattern longer than ${policy.maxPatternLength} characters`, at));
      return;
    }
    try {
      new RegExp(source, 'u');
    } catch (e) {
      out.push(diag('INVALID_SCHEMA', `Invalid regular expression: ${(e as Error).message}`, at));
      return;
    }
    if (!policy.allowSuspiciousPatterns && isSuspiciousPattern(source)) {
      out.push(diag('UNSAFE_PATTERN', `Pattern may backtrack catastrophically: ${source}`, at));
    }
  };
  const visit = (s: JsonSchema, at: string) => {
    if (typeof s === 'boolean') return;
    if (typeof s.pattern === 'string') check(s.pattern, `${at}/pattern`);
    if (isPlainObject(s.patternProperties))
      for (const p of Object.keys(s.patternProperties)) check(p, `${at}/patternProperties/${escapeToken(p)}`);
    forEachSubschema(s, (sub, segments) => visit(sub, `${at}/${segments.map(escapeToken).join('/')}`));
  };
  visit(schema, path);
  return out;
}
