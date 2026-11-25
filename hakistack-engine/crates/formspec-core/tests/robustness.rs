//! Fuzz-style robustness: arbitrary JSON through the compiler and the evaluator must never panic. Deterministic
//! PRNG (no dependencies), so failures reproduce from the printed seed.

use std::cell::RefCell;
use std::collections::HashSet;

use formspec_core::expr::{Limits, Selector};
use formspec_core::json::get_at;
use formspec_core::{Scope, compile, evaluate};
use serde_json::{Map, Value, json};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

const OPS: &[&str] = &[
    "ref", "literal", "count", "sum", "min", "max", "average", "all", "any", "not", "compare",
    "lookup", "cases", "concat", "coalesce", "add", "mul", "sub", "div", "round", "x:nope", "eval",
    "path", "where", "filter", "when", "then", "else", "table", "keys", "default",
];
const STRINGS: &[&str] = &[
    "",
    "/",
    "/a",
    "1/a",
    "0",
    "99/x",
    "/__proto__",
    "~",
    "~2",
    "/a/*",
    "*",
    "==",
    "in",
    "😀",
    "/a~1b",
];

fn random_value(r: &mut Rng, depth: u32) -> Value {
    match if depth > 4 { r.below(4) } else { r.below(7) } {
        0 => Value::Null,
        1 => Value::Bool(r.below(2) == 0),
        2 => json!([0.0, 1.0, -1.5, 1e300, -0.0, 15.0, 16.0, 2.5][r.below(8) as usize]),
        3 => Value::String(STRINGS[r.below(STRINGS.len() as u64) as usize].to_string()),
        4 => Value::Array(
            (0..r.below(4))
                .map(|_| random_value(r, depth + 1))
                .collect(),
        ),
        _ => {
            let mut m = Map::new();
            for _ in 0..r.below(3) + 1 {
                let k = if r.below(3) == 0 {
                    STRINGS[r.below(STRINGS.len() as u64) as usize]
                } else {
                    OPS[r.below(OPS.len() as u64) as usize]
                };
                m.insert(k.to_string(), random_value(r, depth + 1));
            }
            Value::Object(m)
        }
    }
}

struct S<'a> {
    data: &'a Value,
    base: Vec<String>,
    reports: RefCell<usize>,
}
impl Scope for S<'_> {
    fn base(&self) -> &[String] {
        &self.base
    }
    fn read(&self, tokens: &[String]) -> Option<Value> {
        get_at(self.data, tokens).cloned()
    }
    fn select(&self, _s: &Selector, _b: &[String]) -> Vec<Vec<String>> {
        vec![vec!["a".into()], vec!["b".into()]]
    }
    fn plugin(&self, _n: &str, _a: &[Value]) -> Option<Value> {
        None
    }
    fn report(&self, _c: &'static str, _m: String) {
        *self.reports.borrow_mut() += 1;
    }
}

#[test]
fn arbitrary_json_never_panics() {
    let plugins: HashSet<String> = HashSet::new();
    let limits = Limits::default();
    let mut compiled = 0;
    for seed in 1..=40_000u64 {
        let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let input = random_value(&mut r, 0);
        let data = random_value(&mut r, 0);
        let result = std::panic::catch_unwind(|| {
            if let Ok(expr) = compile(&input, "#", &limits, &plugins) {
                let scope = S {
                    data: &data,
                    base: vec!["a".into(), "b".into()],
                    reports: RefCell::new(0),
                };
                let _ = evaluate(&expr.root, &scope);
                return true;
            }
            false
        });
        match result {
            Ok(true) => compiled += 1,
            Ok(false) => {}
            Err(_) => panic!("panic for seed {seed}: expr {input} data {data}"),
        }
    }
    assert!(
        compiled > 1_000,
        "the generator should produce valid expressions too ({compiled})"
    );
}
