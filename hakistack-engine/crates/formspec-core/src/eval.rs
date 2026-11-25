//! Evaluator. Mirrors `src/expr/evaluate.ts` operation for operation.

use serde_json::{Map, Value};

use crate::codes;
use crate::expr::{AggregateOp, CompareOp, Node, RefPath, Selector};
use crate::json::{as_number, json_eq, num, present, truthy};
use crate::number::{js_number_to_string, round_half_away};

/// What an evaluation can see. Implemented by sessions (data + plan) and by tests.
pub trait Scope {
    /// Concrete location of the expression owner, as pointer tokens.
    fn base(&self) -> &[String];
    fn read(&self, tokens: &[String]) -> Option<Value>;
    /// Concrete locations matching a selector, in document order.
    fn select(&self, selector: &Selector, base: &[String]) -> Vec<Vec<String>>;
    /// `None` when the plugin operation is not available.
    fn plugin(&self, name: &str, args: &[Value]) -> Option<Value>;
    fn report(&self, code: &'static str, message: String);
}

/// Concrete tokens of a reference, or `None` when a relative reference climbs above the root.
pub fn resolve_ref(r: &RefPath, base: &[String]) -> Option<Vec<String>> {
    match r.up {
        None => Some(r.tokens.clone()),
        Some(up) if up > base.len() => None,
        Some(up) => {
            let mut out = base[..base.len() - up].to_vec();
            out.extend(r.tokens.iter().cloned());
            Some(out)
        }
    }
}

struct Rebased<'a> {
    inner: &'a dyn Scope,
    base: Vec<String>,
}

impl Scope for Rebased<'_> {
    fn base(&self) -> &[String] {
        &self.base
    }
    fn read(&self, tokens: &[String]) -> Option<Value> {
        self.inner.read(tokens)
    }
    fn select(&self, selector: &Selector, base: &[String]) -> Vec<Vec<String>> {
        self.inner.select(selector, base)
    }
    fn plugin(&self, name: &str, args: &[Value]) -> Option<Value> {
        self.inner.plugin(name, args)
    }
    fn report(&self, code: &'static str, message: String) {
        self.inner.report(code, message)
    }
}

fn type_name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

pub fn compare_values(op: CompareOp, l: &Value, r: &Value) -> bool {
    match op {
        CompareOp::Eq => json_eq(l, r),
        CompareOp::Ne => !json_eq(l, r),
        CompareOp::In => r
            .as_array()
            .is_some_and(|a| a.iter().any(|x| json_eq(l, x))),
        CompareOp::NotIn => r
            .as_array()
            .is_some_and(|a| !a.iter().any(|x| json_eq(l, x))),
        CompareOp::Contains => match (l, r) {
            (Value::String(a), Value::String(b)) => a.contains(b.as_str()),
            (Value::Array(a), _) => a.iter().any(|x| json_eq(x, r)),
            _ => false,
        },
        CompareOp::Lt | CompareOp::Le | CompareOp::Gt | CompareOp::Ge => {
            let ord = match (l, r) {
                (Value::Number(a), Value::Number(b)) => a
                    .as_f64()
                    .zip(b.as_f64())
                    .and_then(|(x, y)| x.partial_cmp(&y)),
                (Value::String(a), Value::String(b)) => Some(a.as_str().cmp(b.as_str())),
                _ => None,
            };
            let Some(ord) = ord else { return false };
            match op {
                CompareOp::Lt => ord.is_lt(),
                CompareOp::Le => ord.is_le(),
                CompareOp::Gt => ord.is_gt(),
                _ => ord.is_ge(),
            }
        }
    }
}

fn finite(n: f64, op: &str, scope: &dyn Scope) -> Value {
    if n.is_finite() {
        num(n)
    } else {
        scope.report(
            codes::TYPE_MISMATCH,
            format!("{op}: result is not a finite number"),
        );
        Value::Null
    }
}

fn numeric_args(op: &str, values: &[Value], scope: &dyn Scope) -> Option<Vec<f64>> {
    let mut out = Vec::with_capacity(values.len());
    for v in values {
        match v {
            Value::Null => return None,
            Value::Number(n) => out.push(n.as_f64()?),
            other => {
                scope.report(
                    codes::TYPE_MISMATCH,
                    format!("{op}: expected numbers, got {}", type_name(other)),
                );
                return None;
            }
        }
    }
    Some(out)
}

fn aggregate(
    op: AggregateOp,
    values: &[Value],
    predicate: Option<&dyn Fn(usize) -> bool>,
    scope: &dyn Scope,
) -> Value {
    let pass = |i: usize, default: &dyn Fn(&Value) -> bool| {
        predicate.map_or_else(|| default(&values[i]), |p| p(i))
    };
    match op {
        AggregateOp::Count => num((0..values.len()).filter(|&i| pass(i, &present)).count() as f64),
        AggregateOp::All => Value::Bool((0..values.len()).all(|i| pass(i, &truthy))),
        AggregateOp::Any => Value::Bool((0..values.len()).any(|i| pass(i, &truthy))),
        AggregateOp::Sum | AggregateOp::Min | AggregateOp::Max | AggregateOp::Average => {
            let name = match op {
                AggregateOp::Sum => "sum",
                AggregateOp::Min => "min",
                AggregateOp::Max => "max",
                _ => "average",
            };
            let mut acc = 0.0;
            let mut n = 0usize;
            let mut best: Option<f64> = None;
            for (i, v) in values.iter().enumerate() {
                if predicate.is_some_and(|p| !p(i)) {
                    continue;
                }
                let x = match v {
                    Value::Null => continue,
                    Value::Number(x) => x.as_f64().unwrap_or(f64::NAN),
                    other => {
                        scope.report(
                            codes::TYPE_MISMATCH,
                            format!("{name}: skipped a {} value", type_name(other)),
                        );
                        continue;
                    }
                };
                n += 1;
                acc += x;
                let better = match best {
                    None => true,
                    Some(b) => match op {
                        AggregateOp::Min => x < b,
                        _ => x > b,
                    },
                };
                if better {
                    best = Some(x);
                }
            }
            match op {
                AggregateOp::Sum => finite(acc, name, scope),
                AggregateOp::Average if n == 0 => Value::Null,
                AggregateOp::Average => finite(acc / n as f64, name, scope),
                _ => best.map_or(Value::Null, num),
            }
        }
    }
}

fn to_text(v: &Value, scope: &dyn Scope) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => js_number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::Bool(b) => b.to_string(),
        _ => {
            scope.report(
                codes::TYPE_MISMATCH,
                "concat: arrays and objects have no text form".into(),
            );
            String::new()
        }
    }
}

fn lookup_key(map: &Map<String, Value>, key: &Value) -> Option<Value> {
    let k = match key {
        Value::String(s) => s.clone(),
        Value::Number(n) => js_number_to_string(n.as_f64()?),
        Value::Bool(b) => b.to_string(),
        _ => return None,
    };
    map.get(&k).cloned()
}

pub fn evaluate(node: &Node, scope: &dyn Scope) -> Value {
    match node {
        Node::Lit(v) => v.clone(),
        Node::Ref(r) => resolve_ref(r, scope.base())
            .and_then(|t| scope.read(&t))
            .unwrap_or(Value::Null),
        Node::Agg(op, args) => {
            let values: Vec<Value> = args.iter().map(|a| evaluate(a, scope)).collect();
            aggregate(*op, &values, None, scope)
        }
        Node::Sel(op, sel) => {
            let locations = scope.select(sel, scope.base());
            let values: Vec<Value> = locations
                .iter()
                .map(|l| scope.read(l).unwrap_or(Value::Null))
                .collect();
            match &sel.filter {
                Some(filter) => {
                    let pred = |i: usize| {
                        let rebased = Rebased {
                            inner: scope,
                            base: locations[i].clone(),
                        };
                        truthy(&evaluate(filter, &rebased))
                    };
                    aggregate(*op, &values, Some(&pred), scope)
                }
                None => aggregate(*op, &values, None, scope),
            }
        }
        Node::Not(a) => Value::Bool(!truthy(&evaluate(a, scope))),
        Node::Cmp(op, a, b) => Value::Bool(compare_values(
            *op,
            &evaluate(a, scope),
            &evaluate(b, scope),
        )),
        Node::Lookup {
            table,
            keys,
            default,
        } => {
            let mut cur = Some(table.clone());
            for k in keys {
                let key = evaluate(k, scope);
                cur = match cur {
                    Some(Value::Array(a)) => key
                        .as_f64()
                        .filter(|f| f.fract() == 0.0 && *f >= 0.0 && (*f as usize) < a.len())
                        .map(|f| a[f as usize].clone()),
                    Some(Value::Object(m)) => lookup_key(&m, &key),
                    _ => None,
                };
                if cur.is_none() {
                    break;
                }
            }
            match cur {
                Some(v) => v,
                None => default.as_ref().map_or(Value::Null, |d| evaluate(d, scope)),
            }
        }
        Node::Cases {
            branches,
            otherwise,
        } => {
            for (when, then) in branches {
                if truthy(&evaluate(when, scope)) {
                    return evaluate(then, scope);
                }
            }
            otherwise
                .as_ref()
                .map_or(Value::Null, |o| evaluate(o, scope))
        }
        Node::Concat(args) => Value::String(
            args.iter()
                .map(|a| to_text(&evaluate(a, scope), scope))
                .collect(),
        ),
        Node::Coalesce(args) => {
            for a in args {
                let v = evaluate(a, scope);
                if !v.is_null() {
                    return v;
                }
            }
            Value::Null
        }
        Node::Add(args) | Node::Mul(args) => {
            let is_add = matches!(node, Node::Add(_));
            let name = if is_add { "add" } else { "mul" };
            let values: Vec<Value> = args.iter().map(|a| evaluate(a, scope)).collect();
            match numeric_args(name, &values, scope) {
                None => Value::Null,
                Some(nums) => {
                    let r = nums.iter().fold(if is_add { 0.0 } else { 1.0 }, |acc, x| {
                        if is_add { acc + x } else { acc * x }
                    });
                    finite(r, name, scope)
                }
            }
        }
        Node::Sub(a, b) | Node::Div(a, b) => {
            let is_div = matches!(node, Node::Div(..));
            let name = if is_div { "div" } else { "sub" };
            let values = [evaluate(a, scope), evaluate(b, scope)];
            match numeric_args(name, &values, scope) {
                None => Value::Null,
                Some(n) if is_div && n[1] == 0.0 => {
                    scope.report(codes::DIVISION_BY_ZERO, "div: division by zero".into());
                    Value::Null
                }
                Some(n) => finite(if is_div { n[0] / n[1] } else { n[0] - n[1] }, name, scope),
            }
        }
        Node::Round(a, digits) => match evaluate(a, scope) {
            Value::Null => Value::Null,
            Value::Number(n) => finite(
                round_half_away(as_number(&Value::Number(n)).unwrap_or(f64::NAN), *digits),
                "round",
                scope,
            ),
            other => {
                scope.report(
                    codes::TYPE_MISMATCH,
                    format!("round: expected a number, got {}", type_name(&other)),
                );
                Value::Null
            }
        },
        Node::Plugin(name, args) => {
            let values: Vec<Value> = args.iter().map(|a| evaluate(a, scope)).collect();
            match scope.plugin(name, &values) {
                Some(v) => v,
                None => {
                    scope.report(
                        codes::UNKNOWN_OPERATION,
                        format!("Plugin operation \"x:{name}\" is not available"),
                    );
                    Value::Null
                }
            }
        }
    }
}
