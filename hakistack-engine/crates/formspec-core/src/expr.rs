//! Expression compiler: validates a JSON expression and normalizes it into an AST. Mirrors `src/expr/ast.ts`.

use std::collections::HashSet;

use serde_json::{Map, Value};

use crate::codes;

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_nodes: usize,
    pub max_depth: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_nodes: 2_000,
            max_depth: 32,
        }
    }
}

/// Absolute (`up == None`) or relative reference.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefPath {
    pub up: Option<usize>,
    pub tokens: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AggregateOp {
    Count,
    Sum,
    Min,
    Max,
    Average,
    All,
    Any,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompareOp {
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    In,
    NotIn,
    Contains,
}

#[derive(Debug, Clone)]
pub struct Selector {
    pub path: RefPath,
    pub where_clause: Option<Map<String, Value>>,
    pub filter: Option<Box<Node>>,
    pub filter_refs: Vec<RefPath>,
}

#[derive(Debug, Clone)]
pub enum Node {
    Lit(Value),
    Ref(RefPath),
    Agg(AggregateOp, Vec<Node>),
    Sel(AggregateOp, Box<Selector>),
    Not(Box<Node>),
    Cmp(CompareOp, Box<Node>, Box<Node>),
    Lookup {
        table: Value,
        keys: Vec<Node>,
        default: Option<Box<Node>>,
    },
    Cases {
        branches: Vec<(Node, Node)>,
        otherwise: Option<Box<Node>>,
    },
    Concat(Vec<Node>),
    Coalesce(Vec<Node>),
    Add(Vec<Node>),
    Mul(Vec<Node>),
    Sub(Box<Node>, Box<Node>),
    Div(Box<Node>, Box<Node>),
    Round(Box<Node>, usize),
    Plugin(String, Vec<Node>),
}

#[derive(Debug, Clone)]
pub struct CompiledExpr {
    pub root: Node,
    pub refs: Vec<RefPath>,
    pub selectors: Vec<Selector>,
    pub plugins: Vec<String>,
    pub node_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompileError {
    pub code: &'static str,
    pub message: String,
    pub at: String,
}

const FORBIDDEN: [&str; 3] = ["__proto__", "prototype", "constructor"];

fn parse_pointer(pointer: &str) -> Result<Vec<String>, String> {
    if pointer.is_empty() {
        return Ok(Vec::new());
    }
    let Some(rest) = pointer.strip_prefix('/') else {
        return Err(format!("JSON Pointer must start with \"/\": {pointer:?}"));
    };
    rest.split('/')
        .map(|seg| {
            let bytes = seg.as_bytes();
            for (i, b) in bytes.iter().enumerate() {
                if *b == b'~' && !matches!(bytes.get(i + 1), Some(b'0') | Some(b'1')) {
                    return Err(format!("Invalid escape in JSON Pointer {pointer:?}"));
                }
            }
            let token = seg.replace("~1", "/").replace("~0", "~");
            if FORBIDDEN.contains(&token.as_str()) {
                return Err(format!(
                    "Path segment \"{token}\" is not allowed ({pointer})"
                ));
            }
            Ok(token)
        })
        .collect()
}

struct Compiler<'a> {
    errors: Vec<CompileError>,
    refs: Vec<RefPath>,
    selectors: Vec<Selector>,
    plugins: Vec<String>,
    count: usize,
    limits: &'a Limits,
    plugin_ops: &'a HashSet<String>,
}

impl Compiler<'_> {
    fn fail(&mut self, code: &'static str, message: impl Into<String>, at: &str) -> Node {
        self.errors.push(CompileError {
            code,
            message: message.into(),
            at: at.to_string(),
        });
        Node::Lit(Value::Null)
    }

    fn parse_ref(&mut self, value: &Value, at: &str, allow_wildcard: bool) -> Option<RefPath> {
        let Some(text) = value.as_str() else {
            self.fail(
                codes::INVALID_EXPRESSION,
                "A reference must be a string (JSON Pointer or relative JSON Pointer)",
                at,
            );
            return None;
        };
        let (up, pointer) = if text.as_bytes().first().is_some_and(u8::is_ascii_digit) {
            let digits_end = text.find('/').unwrap_or(text.len());
            let digits = &text[..digits_end];
            if (digits.len() > 1 && digits.starts_with('0'))
                || !digits.bytes().all(|b| b.is_ascii_digit())
            {
                self.fail(
                    codes::INVALID_EXPRESSION,
                    format!("Invalid relative JSON Pointer {text:?}"),
                    at,
                );
                return None;
            }
            (
                Some(digits.parse::<usize>().unwrap_or(usize::MAX)),
                &text[digits_end..],
            )
        } else {
            (None, text)
        };
        match parse_pointer(pointer) {
            Ok(tokens) => {
                if !allow_wildcard && tokens.iter().any(|t| t == "*") {
                    self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("Wildcards are only allowed in selector paths ({text})"),
                        at,
                    );
                    return None;
                }
                Some(RefPath { up, tokens })
            }
            Err(message) => {
                self.fail(codes::INVALID_EXPRESSION, message, at);
                None
            }
        }
    }

    fn list(
        &mut self,
        items: &[Value],
        here: &str,
        depth: usize,
        sink: &mut Vec<RefPath>,
        in_filter: bool,
    ) -> Vec<Node> {
        items
            .iter()
            .enumerate()
            .map(|(i, a)| self.walk(a, &format!("{here}/{i}"), depth + 1, sink, in_filter))
            .collect()
    }

    fn walk(
        &mut self,
        e: &Value,
        at: &str,
        depth: usize,
        sink: &mut Vec<RefPath>,
        in_filter: bool,
    ) -> Node {
        self.count += 1;
        if self.count > self.limits.max_nodes {
            let max = self.limits.max_nodes;
            return self.fail(
                codes::LIMIT_EXCEEDED,
                format!("Expression exceeds {max} nodes"),
                at,
            );
        }
        if depth > self.limits.max_depth {
            let max = self.limits.max_depth;
            return self.fail(
                codes::LIMIT_EXCEEDED,
                format!("Expression exceeds depth {max}"),
                at,
            );
        }
        let obj = match e {
            Value::Null | Value::Bool(_) | Value::String(_) => return Node::Lit(e.clone()),
            Value::Number(n) => return Node::Lit(crate::json::num(n.as_f64().unwrap_or(0.0))),
            Value::Array(_) => {
                return self.fail(
                    codes::INVALID_EXPRESSION,
                    "Arrays are not expressions; wrap array literals as { \"literal\": [...] }",
                    at,
                );
            }
            Value::Object(o) => o,
        };
        if obj.len() != 1 {
            return self.fail(
                codes::INVALID_EXPRESSION,
                format!(
                    "An operation object needs exactly one key, got {}",
                    obj.len()
                ),
                at,
            );
        }
        let (op, arg) = obj.iter().next().expect("one key");
        let here = format!("{at}/{op}");
        match op.as_str() {
            "ref" => match self.parse_ref(arg, &here, false) {
                Some(r) => {
                    sink.push(r.clone());
                    Node::Ref(r)
                }
                None => Node::Lit(Value::Null),
            },
            "literal" => Node::Lit(arg.clone()),
            "count" | "sum" | "min" | "max" | "average" | "all" | "any" => {
                let agg = match op.as_str() {
                    "count" => AggregateOp::Count,
                    "sum" => AggregateOp::Sum,
                    "min" => AggregateOp::Min,
                    "max" => AggregateOp::Max,
                    "average" => AggregateOp::Average,
                    "all" => AggregateOp::All,
                    _ => AggregateOp::Any,
                };
                match arg {
                    Value::Array(items) => {
                        Node::Agg(agg, self.list(items, &here, depth, sink, in_filter))
                    }
                    Value::Object(sel) => {
                        if in_filter {
                            return self.fail(
                                codes::UNSUPPORTED_FEATURE,
                                "Selectors cannot be nested inside a selector filter",
                                &here,
                            );
                        }
                        match self.selector(sel, &here, depth) {
                            Some(s) => Node::Sel(agg, Box::new(s)),
                            None => Node::Lit(Value::Null),
                        }
                    }
                    _ => self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("\"{op}\" takes an array of expressions or a selector object"),
                        &here,
                    ),
                }
            }
            "not" => Node::Not(Box::new(self.walk(arg, &here, depth + 1, sink, in_filter))),
            "compare" => {
                let parsed = arg.as_array().filter(|a| a.len() == 3).and_then(|a| {
                    let op = match a[1].as_str()? {
                        "==" => CompareOp::Eq,
                        "!=" => CompareOp::Ne,
                        "<" => CompareOp::Lt,
                        "<=" => CompareOp::Le,
                        ">" => CompareOp::Gt,
                        ">=" => CompareOp::Ge,
                        "in" => CompareOp::In,
                        "notIn" => CompareOp::NotIn,
                        "contains" => CompareOp::Contains,
                        _ => return None,
                    };
                    Some((op, a))
                });
                match parsed {
                    Some((cmp, a)) => {
                        let l = self.walk(&a[0], &format!("{here}/0"), depth + 1, sink, in_filter);
                        let r = self.walk(&a[2], &format!("{here}/2"), depth + 1, sink, in_filter);
                        Node::Cmp(cmp, Box::new(l), Box::new(r))
                    }
                    None => self.fail(codes::INVALID_EXPRESSION, "\"compare\" takes [left, op, right] with op one of == != < <= > >= in notIn contains", &here),
                }
            }
            "lookup" => {
                let Some(o) = arg.as_object().filter(|o| {
                    o.contains_key("table") && o.get("keys").is_some_and(Value::is_array)
                }) else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        "\"lookup\" takes { table, keys: [...], default? }",
                        &here,
                    );
                };
                let extra: Vec<&String> = o
                    .keys()
                    .filter(|k| !matches!(k.as_str(), "table" | "keys" | "default"))
                    .collect();
                if !extra.is_empty() {
                    let names = extra
                        .iter()
                        .map(|s| s.as_str())
                        .collect::<Vec<_>>()
                        .join(", ");
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("Unknown \"lookup\" member(s): {names}"),
                        &here,
                    );
                }
                let keys = o["keys"].as_array().expect("checked");
                let keys = self.list(keys, &format!("{here}/keys"), depth, sink, in_filter);
                let default = o.get("default").map(|d| {
                    Box::new(self.walk(d, &format!("{here}/default"), depth + 1, sink, in_filter))
                });
                Node::Lookup {
                    table: o["table"].clone(),
                    keys,
                    default,
                }
            }
            "cases" => {
                let Some(items) = arg.as_array().filter(|a| !a.is_empty()) else {
                    return self.fail(codes::INVALID_EXPRESSION, "\"cases\" takes a non-empty array of { when, then } and an optional final { else }", &here);
                };
                let mut branches = Vec::new();
                let mut otherwise = None;
                for (i, b) in items.iter().enumerate() {
                    let bw = format!("{here}/{i}");
                    match b.as_object() {
                        Some(o) if o.len() == 1 && o.contains_key("else") => {
                            if i != items.len() - 1 {
                                return self.fail(
                                    codes::INVALID_EXPRESSION,
                                    "{ \"else\" } must be the last branch",
                                    &bw,
                                );
                            }
                            otherwise = Some(Box::new(self.walk(
                                &o["else"],
                                &format!("{bw}/else"),
                                depth + 1,
                                sink,
                                in_filter,
                            )));
                        }
                        Some(o)
                            if o.len() == 2 && o.contains_key("when") && o.contains_key("then") =>
                        {
                            let w = self.walk(
                                &o["when"],
                                &format!("{bw}/when"),
                                depth + 1,
                                sink,
                                in_filter,
                            );
                            let t = self.walk(
                                &o["then"],
                                &format!("{bw}/then"),
                                depth + 1,
                                sink,
                                in_filter,
                            );
                            branches.push((w, t));
                        }
                        _ => {
                            return self.fail(
                                codes::INVALID_EXPRESSION,
                                "Each branch is { when, then } or a final { else }",
                                &bw,
                            );
                        }
                    }
                }
                Node::Cases {
                    branches,
                    otherwise,
                }
            }
            "concat" | "coalesce" | "add" | "mul" => {
                let Some(items) = arg.as_array() else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("\"{op}\" takes an array of expressions"),
                        &here,
                    );
                };
                let args = self.list(items, &here, depth, sink, in_filter);
                match op.as_str() {
                    "concat" => Node::Concat(args),
                    "coalesce" => Node::Coalesce(args),
                    "add" => Node::Add(args),
                    _ => Node::Mul(args),
                }
            }
            "sub" | "div" => {
                let Some(items) = arg.as_array().filter(|a| a.len() == 2) else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("\"{op}\" takes exactly two expressions"),
                        &here,
                    );
                };
                let a = Box::new(self.walk(
                    &items[0],
                    &format!("{here}/0"),
                    depth + 1,
                    sink,
                    in_filter,
                ));
                let b = Box::new(self.walk(
                    &items[1],
                    &format!("{here}/1"),
                    depth + 1,
                    sink,
                    in_filter,
                ));
                if op == "sub" {
                    Node::Sub(a, b)
                } else {
                    Node::Div(a, b)
                }
            }
            "round" => {
                let Some(items) = arg.as_array().filter(|a| (1..=2).contains(&a.len())) else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        "\"round\" takes [value] or [value, digits]",
                        &here,
                    );
                };
                let digits = match items.get(1) {
                    None => Some(0),
                    Some(Value::Number(n)) => n
                        .as_f64()
                        .filter(|f| f.fract() == 0.0 && (0.0..=15.0).contains(f))
                        .map(|f| f as usize),
                    Some(_) => None,
                };
                let Some(digits) = digits else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        "\"round\" digits must be an integer literal between 0 and 15",
                        &format!("{here}/1"),
                    );
                };
                Node::Round(
                    Box::new(self.walk(
                        &items[0],
                        &format!("{here}/0"),
                        depth + 1,
                        sink,
                        in_filter,
                    )),
                    digits,
                )
            }
            plugin if plugin.starts_with("x:") => {
                let name = &plugin[2..];
                if !self.plugin_ops.contains(name) {
                    return self.fail(
                        codes::UNKNOWN_OPERATION,
                        format!("Operation \"{plugin}\" is not registered. Plugins must be registered on the runtime explicitly."),
                        &here,
                    );
                }
                let Some(items) = arg.as_array() else {
                    return self.fail(
                        codes::INVALID_EXPRESSION,
                        format!("\"{plugin}\" takes an array of expressions"),
                        &here,
                    );
                };
                if !self.plugins.iter().any(|p| p == name) {
                    self.plugins.push(name.to_string());
                }
                Node::Plugin(
                    name.to_string(),
                    self.list(items, &here, depth, sink, in_filter),
                )
            }
            other => self.fail(
                codes::UNKNOWN_OPERATION,
                format!("Unknown operation \"{other}\""),
                &here,
            ),
        }
    }

    fn selector(&mut self, s: &Map<String, Value>, at: &str, depth: usize) -> Option<Selector> {
        let extra: Vec<&str> = s
            .keys()
            .map(String::as_str)
            .filter(|k| !matches!(*k, "path" | "where" | "filter"))
            .collect();
        if !extra.is_empty() {
            self.fail(
                codes::INVALID_EXPRESSION,
                format!("Unknown selector member(s): {}", extra.join(", ")),
                at,
            );
            return None;
        }
        if !s.contains_key("path") && !s.contains_key("where") {
            self.fail(
                codes::INVALID_EXPRESSION,
                "A selector needs \"path\", \"where\" or both",
                at,
            );
            return None;
        }
        let path = match s.get("path") {
            Some(p) => self.parse_ref(p, &format!("{at}/path"), true)?,
            None => RefPath {
                up: None,
                tokens: Vec::new(),
            },
        };
        let where_clause = match s.get("where") {
            Some(Value::Object(w)) => Some(w.clone()),
            Some(_) => {
                self.fail(
                    codes::INVALID_EXPRESSION,
                    "\"where\" must be an object of schema keywords",
                    &format!("{at}/where"),
                );
                return None;
            }
            None => None,
        };
        let mut filter_refs = Vec::new();
        let filter = s.get("filter").map(|f| {
            Box::new(self.walk(
                f,
                &format!("{at}/filter"),
                depth + 1,
                &mut filter_refs,
                true,
            ))
        });
        let sel = Selector {
            path,
            where_clause,
            filter,
            filter_refs,
        };
        self.selectors.push(sel.clone());
        Some(sel)
    }
}

/// Compiles an expression. Never panics on any JSON input; all problems are returned as errors located at `at`.
pub fn compile(
    input: &Value,
    at: &str,
    limits: &Limits,
    plugin_ops: &HashSet<String>,
) -> Result<CompiledExpr, Vec<CompileError>> {
    let mut c = Compiler {
        errors: Vec::new(),
        refs: Vec::new(),
        selectors: Vec::new(),
        plugins: Vec::new(),
        count: 0,
        limits,
        plugin_ops,
    };
    let mut refs = Vec::new();
    let root = c.walk(input, at, 0, &mut refs, false);
    c.refs = refs;
    if !c.errors.is_empty() {
        return Err(c.errors);
    }
    Ok(CompiledExpr {
        root,
        refs: c.refs,
        selectors: c.selectors,
        plugins: c.plugins,
        node_count: c.count,
    })
}
