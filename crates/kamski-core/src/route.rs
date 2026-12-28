use std::cmp::Ordering;

use kamski_validation::DeclarationError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParamValue {
    Single(String),
    Rest(Vec<String>),
}

pub type Params = Vec<(String, ParamValue)>;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Segment {
    Static(String),
    Param(String),
    Rest(String),
}

/// A parsed route pattern such as `/users/[id]` or `/files/[...path]`.
/// Matching ignores empty request segments (trailing slash, `//`),
/// percent-decodes each segment, and treats a parameter value containing
/// control characters as a non-match.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoutePattern {
    raw: String,
    segments: Vec<Segment>,
}

fn declaration_error(pattern: &str, cause: &str, fix: &str) -> DeclarationError {
    DeclarationError(format!("route pattern {pattern:?}: {cause}; {fix}"))
}

fn valid_param_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

impl RoutePattern {
    pub fn parse(pattern: &str) -> Result<RoutePattern, DeclarationError> {
        if !pattern.starts_with('/') {
            return Err(declaration_error(
                pattern,
                "a route pattern must start with '/'",
                "write the path from the root, e.g. \"/users/[id]\"",
            ));
        }
        if pattern == "/" {
            return Ok(RoutePattern {
                raw: pattern.to_string(),
                segments: Vec::new(),
            });
        }
        let parts: Vec<&str> = pattern[1..].split('/').collect();
        let mut segments = Vec::with_capacity(parts.len());
        let mut names: Vec<String> = Vec::new();
        for (index, part) in parts.iter().enumerate() {
            if part.is_empty() {
                return Err(declaration_error(
                    pattern,
                    "empty segment (duplicate or trailing '/')",
                    "remove the extra '/' from the pattern",
                ));
            }
            let segment = if part.starts_with('[') || part.ends_with(']') {
                let Some(inner) = part.strip_prefix('[').and_then(|p| p.strip_suffix(']')) else {
                    return Err(declaration_error(
                        pattern,
                        &format!("segment {part:?} is a malformed parameter"),
                        "write a parameter as a whole segment: [name] or [...name]",
                    ));
                };
                let (name, is_rest) = match inner.strip_prefix("...") {
                    Some(name) => (name, true),
                    None => (inner, false),
                };
                if !valid_param_name(name) {
                    return Err(declaration_error(
                        pattern,
                        &format!(
                            "parameter name {name:?} must start with a letter or '_' \
                             and contain only letters, digits and '_'"
                        ),
                        "rename the parameter",
                    ));
                }
                if is_rest && index != parts.len() - 1 {
                    return Err(declaration_error(
                        pattern,
                        &format!("rest parameter [...{name}] is not the last segment"),
                        "move the rest parameter to the end of the pattern",
                    ));
                }
                if names.iter().any(|n| n == name) {
                    return Err(declaration_error(
                        pattern,
                        &format!("parameter name {name:?} is used twice"),
                        "give each parameter a distinct name",
                    ));
                }
                names.push(name.to_string());
                if is_rest {
                    Segment::Rest(name.to_string())
                } else {
                    Segment::Param(name.to_string())
                }
            } else if part.contains('[') || part.contains(']') {
                return Err(declaration_error(
                    pattern,
                    &format!("segment {part:?} mixes static text with '[' or ']'"),
                    "a parameter must occupy the whole segment: [name] or [...name]",
                ));
            } else {
                Segment::Static(part.to_string())
            };
            segments.push(segment);
        }
        Ok(RoutePattern {
            raw: pattern.to_string(),
            segments,
        })
    }

    pub fn as_str(&self) -> &str {
        &self.raw
    }

    /// Names of single-segment parameters, in pattern order.
    pub fn param_names(&self) -> Vec<&str> {
        self.segments
            .iter()
            .filter_map(|s| match s {
                Segment::Param(name) => Some(name.as_str()),
                _ => None,
            })
            .collect()
    }

    /// Names of rest parameters (at most one), in pattern order.
    pub fn rest_names(&self) -> Vec<&str> {
        self.segments
            .iter()
            .filter_map(|s| match s {
                Segment::Rest(name) => Some(name.as_str()),
                _ => None,
            })
            .collect()
    }

    /// All parameter names (single and rest), in pattern order.
    pub fn all_param_names(&self) -> Vec<&str> {
        self.segments
            .iter()
            .filter_map(|s| match s {
                Segment::Param(name) | Segment::Rest(name) => Some(name.as_str()),
                Segment::Static(_) => None,
            })
            .collect()
    }

    /// Specificity order for routing (spec B-02): compare segment by
    /// segment, where a static segment beats a parameter and a
    /// parameter beats a rest parameter. A pattern that ends exactly
    /// beats one that continues with a rest parameter, which also
    /// matches the shorter path. Patterns of equal specificity compare
    /// `Equal`; the router breaks that tie by registration order.
    /// Static segment text and parameter names do not take part.
    pub fn specificity_cmp(&self, other: &RoutePattern) -> Ordering {
        fn rank(segment: Option<&Segment>) -> u8 {
            match segment {
                Some(Segment::Static(_)) => 0,
                Some(Segment::Param(_)) => 1,
                // Ended exactly: more specific than a trailing rest
                // parameter that matched zero segments.
                None => 2,
                Some(Segment::Rest(_)) => 3,
            }
        }
        let length = self.segments.len().max(other.segments.len());
        for index in 0..length {
            let order = rank(self.segments.get(index)).cmp(&rank(other.segments.get(index)));
            if order != Ordering::Equal {
                return order;
            }
        }
        Ordering::Equal
    }

    pub fn match_path(&self, path: &str) -> Option<Params> {
        let request_segments: Vec<String> = path
            .split('/')
            .filter(|s| !s.is_empty())
            .map(percent_decode)
            .collect();
        let mut params = Vec::new();
        let mut index = 0;
        for segment in &self.segments {
            match segment {
                Segment::Static(expected) => {
                    if request_segments.get(index) != Some(expected) {
                        return None;
                    }
                    index += 1;
                }
                Segment::Param(name) => {
                    let value = request_segments.get(index)?;
                    if value.chars().any(char::is_control) {
                        return None;
                    }
                    params.push((name.clone(), ParamValue::Single(value.clone())));
                    index += 1;
                }
                Segment::Rest(name) => {
                    let rest = &request_segments[index..];
                    if rest.iter().any(|s| s.chars().any(char::is_control)) {
                        return None;
                    }
                    params.push((name.clone(), ParamValue::Rest(rest.to_vec())));
                    index = request_segments.len();
                }
            }
        }
        if index != request_segments.len() {
            return None;
        }
        Some(params)
    }
}

/// Percent-decode one segment. A malformed escape (`%zz`, a trailing `%`)
/// or a byte sequence that is not valid UTF-8 leaves the segment exactly
/// as written, so validation downstream sees the raw text.
pub(crate) fn percent_decode(segment: &str) -> String {
    if !segment.contains('%') {
        return segment.to_string();
    }
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
            match (
                bytes.get(i + 1).copied().and_then(hex),
                bytes.get(i + 2).copied().and_then(hex),
            ) {
                (Some(hi), Some(lo)) => {
                    out.push(hi * 16 + lo);
                    i += 3;
                }
                _ => return segment.to_string(),
            }
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| segment.to_string())
}
