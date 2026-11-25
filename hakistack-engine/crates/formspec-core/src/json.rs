//! JSON value helpers with the semantics the TypeScript engine uses.

use serde_json::{Number, Value};

/// JSON equality: numbers by numeric value (`1 == 1.0`), arrays by position, objects by key set.
pub fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(p, q)| json_eq(p, q))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).is_some_and(|w| json_eq(v, w)))
        }
        _ => a == b,
    }
}

/// False for null, false, 0, NaN, "" and []. Everything else is true.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(_) => true,
    }
}

/// `count`'s default predicate: anything but null and false.
pub fn present(v: &Value) -> bool {
    !matches!(v, Value::Null | Value::Bool(false))
}

/// f64 → JSON number. Integral values within the exact range become integers so `3.0` and `3` serialize alike;
/// `-0` becomes `0`. Non-finite values are not JSON and become `null`.
pub fn num(f: f64) -> Value {
    if !f.is_finite() {
        return Value::Null;
    }
    if f == 0.0 {
        return Value::Number(Number::from(0));
    }
    if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
        return Value::Number(Number::from(f as i64));
    }
    Number::from_f64(f).map_or(Value::Null, Value::Number)
}

pub fn as_number(v: &Value) -> Option<f64> {
    v.as_f64()
}

/// Own-property read through pointer tokens. Arrays accept canonical indices only.
pub fn get_at<'a>(root: &'a Value, tokens: &[String]) -> Option<&'a Value> {
    let mut cur = root;
    for t in tokens {
        cur = match cur {
            Value::Object(m) => m.get(t)?,
            Value::Array(a) => {
                if !is_index(t) {
                    return None;
                }
                a.get(t.parse::<usize>().ok()?)?
            }
            _ => return None,
        };
    }
    Some(cur)
}

pub fn is_index(t: &str) -> bool {
    t == "0" || (!t.is_empty() && !t.starts_with('0') && t.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_compare_by_value() {
        assert!(json_eq(&json!(1), &json!(1.0)));
        assert!(json_eq(&json!({"a": [1, 2]}), &json!({"a": [1.0, 2]})));
        assert!(!json_eq(&json!(1), &json!("1")));
    }

    #[test]
    fn num_normalizes() {
        assert_eq!(num(3.0), json!(3));
        assert_eq!(num(-0.0), json!(0));
        assert_eq!(num(f64::INFINITY), Value::Null);
        assert_eq!(num(0.5), json!(0.5));
    }

    #[test]
    fn index_tokens() {
        assert!(is_index("0"));
        assert!(is_index("12"));
        assert!(!is_index("01"));
        assert!(!is_index("-1"));
        assert!(!is_index(""));
    }
}
