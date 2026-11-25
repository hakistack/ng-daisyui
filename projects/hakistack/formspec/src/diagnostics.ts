export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export type DiagnosticCode =
  | 'INVALID_POINTER'
  | 'FORBIDDEN_PATH'
  | 'UNKNOWN_PATH'
  | 'INVALID_SCHEMA'
  | 'UNRESOLVED_REF'
  | 'REMOTE_REF_BLOCKED'
  | 'LIMIT_EXCEEDED'
  | 'UNSAFE_PATTERN'
  | 'INVALID_EXPRESSION'
  | 'UNKNOWN_OPERATION'
  | 'CIRCULAR_DEPENDENCY'
  | 'UNSUPPORTED_FEATURE'
  | 'TYPE_MISMATCH'
  | 'DIVISION_BY_ZERO'
  | 'READ_ONLY'
  | 'COMPUTED_FIELD'
  | 'UNKNOWN_WIDGET'
  | 'INVALID_UI_SCHEMA'
  | 'PLUGIN_NOT_TRUSTED'
  | 'CHECK_FAILED'
  | 'ENGINE_UNAVAILABLE'
  | 'ENGINE_MISMATCH'
  | 'DISPOSED'
  | 'INVALID_MANIFEST'
  | 'INVALID_SNAPSHOT';

/** A structured, serializable report. Engines never throw for problems that a form author can fix. */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** Where the problem is: a schema location (`#/properties/a/x-computed`) or a data pointer (`/a`). */
  readonly at?: string;
}

export class FormspecError extends Error {
  override readonly name = 'FormspecError';
  constructor(
    readonly code: DiagnosticCode,
    message: string,
    readonly at?: string,
  ) {
    super(message);
  }

  toDiagnostic(): Diagnostic {
    return { code: this.code, severity: 'error', message: this.message, at: this.at };
  }
}

export function diag(code: DiagnosticCode, message: string, at?: string, severity: DiagnosticSeverity = 'error'): Diagnostic {
  return at === undefined ? { code, severity, message } : { code, severity, message, at };
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error');
}
