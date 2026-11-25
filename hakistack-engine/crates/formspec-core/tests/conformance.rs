//! Runs the shared expression corpus that the TypeScript engine also runs
//! (`projects/hakistack/formspec/conformance/expressions.json`). Any divergence between engines fails here or there.

use std::cell::RefCell;
use std::collections::{BTreeSet, HashSet};
use std::path::PathBuf;

use formspec_core::expr::{Limits, Selector};
use formspec_core::json::{get_at, json_eq};
use formspec_core::{Scope, compile, evaluate};
use serde_json::Value;

struct TestScope<'a> {
    data: &'a Value,
    base: Vec<String>,
    reports: RefCell<BTreeSet<&'static str>>,
}

impl Scope for TestScope<'_> {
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
        self.reports.borrow_mut().insert(code);
    }
}

fn corpus() -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../projects/hakistack/formspec/conformance/expressions.json");
    let text =
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&text).expect("corpus is valid JSON")
}

fn pointer_tokens(p: &str) -> Vec<String> {
    if p.is_empty() {
        return Vec::new();
    }
    p[1..]
        .split('/')
        .map(|t| t.replace("~1", "/").replace("~0", "~"))
        .collect()
}

#[test]
fn expression_corpus_matches_typescript_engine() {
    let corpus = corpus();
    let none = HashSet::new();
    let mut failures = Vec::new();
    let cases = corpus["cases"].as_array().expect("cases");
    for case in cases {
        let name = case["name"].as_str().unwrap_or("?");
        let compiled = match compile(&case["expr"], "#", &Limits::default(), &none) {
            Ok(c) => c,
            Err(errors) => {
                failures.push(format!("{name}: did not compile: {errors:?}"));
                continue;
            }
        };
        let scope = TestScope {
            data: &case["data"],
            base: pointer_tokens(case.get("base").and_then(Value::as_str).unwrap_or("")),
            reports: RefCell::new(BTreeSet::new()),
        };
        let got = evaluate(&compiled.root, &scope);
        if !json_eq(&got, &case["expected"]) || got.is_number() != case["expected"].is_number() {
            failures.push(format!("{name}: expected {} got {got}", case["expected"]));
        }
        let want: BTreeSet<&str> = case
            .get("reports")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let have: BTreeSet<&str> = scope.reports.borrow().iter().copied().collect();
        if want != have {
            failures.push(format!("{name}: reports {have:?}, expected {want:?}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} cases diverge:\n{}",
        failures.len(),
        cases.len(),
        failures.join("\n")
    );
}

#[test]
fn invalid_expressions_are_rejected_with_the_same_codes() {
    let corpus = corpus();
    let none = HashSet::new();
    let mut failures = Vec::new();
    for case in corpus["invalid"].as_array().expect("invalid") {
        let name = case["name"].as_str().unwrap_or("?");
        match compile(&case["expr"], "#", &Limits::default(), &none) {
            Ok(_) => failures.push(format!("{name}: compiled but should not")),
            Err(errors) => {
                let codes: HashSet<&str> = errors.iter().map(|e| e.code).collect();
                for want in case["reports"]
                    .as_array()
                    .expect("reports")
                    .iter()
                    .filter_map(Value::as_str)
                {
                    if !codes.contains(want) {
                        failures.push(format!("{name}: missing {want}, got {codes:?}"));
                    }
                }
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn limits_are_enforced() {
    let none = HashSet::new();
    let mut deep = Value::from(1);
    for _ in 0..40 {
        deep = serde_json::json!({ "not": deep });
    }
    let err = compile(&deep, "#", &Limits::default(), &none).unwrap_err();
    assert_eq!(err[0].code, "LIMIT_EXCEEDED");
}
