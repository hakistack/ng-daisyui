//! formspec expression language, in Rust.
//!
//! Same contract as the TypeScript engine in `@hakistack/formspec` (`src/expr/`): JSON-only expressions, no code
//! execution, deterministic results. Parity is not assumed: `tests/conformance.rs` runs the shared corpus
//! `projects/hakistack/formspec/conformance/expressions.json`, which the TypeScript engine also runs.
//!
//! The crate is plain Rust (no `wasm-bindgen`), so servers written in Rust can evaluate the same computed values
//! and `x-rules` assertions as the browser.

pub mod eval;
pub mod expr;
pub mod json;
pub mod number;

pub use eval::{Scope, evaluate};
pub use expr::{
    AggregateOp, CompareOp, CompileError, CompiledExpr, Limits, Node, RefPath, Selector, compile,
};

/// Diagnostic codes shared with the TypeScript engine (`DiagnosticCode`).
pub mod codes {
    pub const INVALID_EXPRESSION: &str = "INVALID_EXPRESSION";
    pub const UNKNOWN_OPERATION: &str = "UNKNOWN_OPERATION";
    pub const UNSUPPORTED_FEATURE: &str = "UNSUPPORTED_FEATURE";
    pub const LIMIT_EXCEEDED: &str = "LIMIT_EXCEEDED";
    pub const FORBIDDEN_PATH: &str = "FORBIDDEN_PATH";
    pub const TYPE_MISMATCH: &str = "TYPE_MISMATCH";
    pub const DIVISION_BY_ZERO: &str = "DIVISION_BY_ZERO";
}
