//! WASM boundary for `formspec-core` (ABI v1).
//!
//! Strings cross the boundary as JSON. `WasmDocument` keeps data resident in WASM memory so repeated evaluations
//! pay only for compute; `evaluate_rows_json` pays for serialization on every call. The benchmark in
//! `projects/hakistack/formspec/bench/wasm-vs-ts.mjs` measures both against the TypeScript engine.

use std::cell::RefCell;
use std::collections::HashSet;

use formspec_core::expr::Selector;
use formspec_core::json::get_at;
use formspec_core::{CompiledExpr, Limits, Scope, compile, evaluate};
use serde_json::Value;
use wasm_bindgen::prelude::*;

/// Bumped on any breaking change of the exported functions.
#[wasm_bindgen]
pub fn abi_version() -> u32 {
    1
}

struct DocScope<'a> {
    data: &'a Value,
    base: Vec<String>,
    reports: RefCell<Vec<&'static str>>,
}

impl Scope for DocScope<'_> {
    fn base(&self) -> &[String] {
        &self.base
    }
    fn read(&self, tokens: &[String]) -> Option<Value> {
        get_at(self.data, tokens).cloned()
    }
    fn select(&self, _selector: &Selector, _base: &[String]) -> Vec<Vec<String>> {
        Vec::new()
    }
    fn plugin(&self, _name: &str, _args: &[Value]) -> Option<Value> {
        None
    }
    fn report(&self, code: &'static str, _message: String) {
        self.reports.borrow_mut().push(code);
    }
}

#[wasm_bindgen]
pub struct WasmExpr {
    compiled: CompiledExpr,
}

#[wasm_bindgen]
pub struct WasmDocument {
    data: Value,
}

#[wasm_bindgen]
impl WasmDocument {
    pub fn parse(json: &str) -> Result<WasmDocument, JsValue> {
        serde_json::from_str(json)
            .map(|data| WasmDocument { data })
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

fn rows(data: &Value, array: &[String]) -> usize {
    get_at(data, array)
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
}

fn eval_rows(expr: &CompiledExpr, data: &Value, array_pointer: &str, field: &str) -> Vec<Value> {
    let array: Vec<String> = array_pointer
        .split('/')
        .skip(1)
        .map(str::to_string)
        .collect();
    (0..rows(data, &array))
        .map(|i| {
            let mut base = array.clone();
            base.push(i.to_string());
            base.push(field.to_string());
            let scope = DocScope {
                data,
                base,
                reports: RefCell::new(Vec::new()),
            };
            evaluate(&expr.root, &scope)
        })
        .collect()
}

#[wasm_bindgen]
impl WasmExpr {
    pub fn compile(expr_json: &str) -> Result<WasmExpr, JsValue> {
        let expr: Value =
            serde_json::from_str(expr_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        compile(&expr, "#", &Limits::default(), &HashSet::new())
            .map(|compiled| WasmExpr { compiled })
            .map_err(|errors| JsValue::from_str(&format!("{errors:?}")))
    }

    /// Evaluates once per item of the array at `array_pointer`, with base `<array>/<i>/<field>`. Serializes both ways.
    pub fn evaluate_rows_json(
        &self,
        data_json: &str,
        array_pointer: &str,
        field: &str,
    ) -> Result<String, JsValue> {
        let data: Value =
            serde_json::from_str(data_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Value::Array(eval_rows(&self.compiled, &data, array_pointer, field)).to_string())
    }

    /// Same against a resident document; returns a sum so the result transfer does not dominate.
    pub fn evaluate_rows_resident(
        &self,
        doc: &WasmDocument,
        array_pointer: &str,
        field: &str,
    ) -> f64 {
        eval_rows(&self.compiled, &doc.data, array_pointer, field)
            .iter()
            .filter_map(Value::as_f64)
            .sum()
    }

    /// One evaluation at `base` against a resident document (per-keystroke shape).
    pub fn evaluate_once(&self, doc: &WasmDocument, base: &str) -> String {
        let scope = DocScope {
            data: &doc.data,
            base: base.split('/').skip(1).map(str::to_string).collect(),
            reports: RefCell::new(Vec::new()),
        };
        evaluate(&self.compiled.root, &scope).to_string()
    }
}
