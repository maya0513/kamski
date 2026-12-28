///|
/// Route patterns (SPEC C-01, C-02): `/users/[id]`, `/files/[...rest]`.
/// Matching ignores empty path segments, percent-decodes each segment,
/// and refuses param values containing control characters. A broken
/// escape or invalid UTF-8 stays raw so downstream validation sees
/// the original text.
#derive(Eq, Debug)
pub(all) enum ParamValue {
  Single(String)
  Rest(Array[String])
}

///|
#derive(Eq, Debug)
pub struct RouteMatch {
  params : Array[(String, ParamValue)]
}

///|
pub fn RouteMatch::params(self : RouteMatch) -> Array[(String, ParamValue)] {
  self.params.copy()
}

///|
pub fn RouteMatch::get(self : RouteMatch, name : String) -> String? {
  for (param_name, value) in self.params {
    if param_name == name && value is Single(text) {
      return Some(text)
    }
  }
  None
}

///|
pub fn RouteMatch::get_rest(self : RouteMatch, name : String) -> Array[String]? {
  for (param_name, value) in self.params {
    if param_name == name && value is Rest(segments) {
      return Some(segments.copy())
    }
  }
  None
}

///|
pub enum Segment {
  Static(String)
  Param(String)
  Rest(String)
}

///|
pub struct RoutePattern {
  source : String
  segments : Array[Segment]
}

///|
fn param_name_ok(name : String) -> Bool {
  let chars = name.to_array()
  if chars.is_empty() {
    return false
  }
  let first = chars[0]
  if !(first.is_ascii_alphabetic() || first == '_') {
    return false
  }
  chars.all(fn(c) { c.is_ascii_alphabetic() || c.is_ascii_digit() || c == '_' })
}

///|
/// Parses a route pattern. Duplicate, empty, or malformed param
/// names, a rest segment anywhere but last, more than one rest, and
/// empty segments are declaration errors (SPEC C-01).
pub fn RoutePattern::parse(
  pattern : String,
) -> Result[RoutePattern, @validation.DeclarationError] {
  let location = "route pattern \{pattern}"
  if !pattern.has_prefix("/") {
    return Err(
      decl_error(
        "invalid_route_pattern", location, "pattern does not start with /", "declare an absolute pattern like /users/[id]",
      ),
    )
  }
  if pattern == "/" {
    return Ok({ source: pattern, segments: [], })
  }
  let raw_segments = split_char(pattern[1:].to_owned(), '/')
  let segments : Array[Segment] = []
  let names : Array[String] = []
  for i, raw in raw_segments {
    if raw.is_empty() {
      return Err(
        decl_error(
          "invalid_route_pattern", location, "pattern contains an empty segment",
          "remove the doubled or trailing slash",
        ),
      )
    }
    if raw.has_prefix("[...") && raw.has_suffix("]") {
      let name = raw[4:raw.length() - 1].to_owned()
      if i != raw_segments.length() - 1 {
        return Err(
          decl_error(
            "invalid_route_pattern",
            location,
            "rest segment [...\{name}] is not the last segment",
            "move the rest segment to the end of the pattern",
          ),
        )
      }
      if !param_name_ok(name) {
        return Err(
          decl_error(
            "invalid_route_pattern",
            location,
            "rest param name \{name} is empty or malformed",
            "use a name like [A-Za-z_][A-Za-z0-9_]*",
          ),
        )
      }
      if names.contains(name) {
        return Err(
          decl_error(
            "invalid_route_pattern",
            location,
            "param name \{name} is declared more than once",
            "give each param a distinct name",
          ),
        )
      }
      names.push(name)
      segments.push(Rest(name))
    } else if raw.has_prefix("[") && raw.has_suffix("]") && raw.length() >= 2 {
      let name = raw[1:raw.length() - 1].to_owned()
      if !param_name_ok(name) {
        return Err(
          decl_error(
            "invalid_route_pattern",
            location,
            "param name \{name} is empty or malformed",
            "use a name like [A-Za-z_][A-Za-z0-9_]*",
          ),
        )
      }
      if names.contains(name) {
        return Err(
          decl_error(
            "invalid_route_pattern",
            location,
            "param name \{name} is declared more than once",
            "give each param a distinct name",
          ),
        )
      }
      names.push(name)
      segments.push(Param(name))
    } else if raw.contains("[") || raw.contains("]") {
      return Err(
        decl_error(
          "invalid_route_pattern",
          location,
          "segment \{raw} contains a stray bracket",
          "declare params as whole segments like [id]",
        ),
      )
    } else {
      segments.push(Static(raw))
    }
  }
  Ok({ source: pattern, segments, })
}

///|
pub fn RoutePattern::source(self : RoutePattern) -> String {
  self.source
}

///|
/// Param and rest names in declaration order.
pub fn RoutePattern::param_names(self : RoutePattern) -> Array[String] {
  let names : Array[String] = []
  for segment in self.segments {
    match segment {
      Param(name) | Rest(name) => names.push(name)
      Static(_) => ()
    }
  }
  names
}

///|
pub fn RoutePattern::rest_name(self : RoutePattern) -> String? {
  for segment in self.segments {
    if segment is Rest(name) {
      return Some(name)
    }
  }
  None
}

///|
/// Matches a raw (not percent-decoded) path. Empty segments are
/// ignored, so a trailing slash or doubled slash still matches.
/// Static segments compare against the decoded path segment.
pub fn RoutePattern::match_path(
  self : RoutePattern,
  path : String,
) -> RouteMatch? {
  let path_segments : Array[String] = []
  for raw in split_char(path, '/') {
    if !raw.is_empty() {
      path_segments.push(percent_decode(raw, false))
    }
  }
  let params : Array[(String, ParamValue)] = []
  let mut index = 0
  for segment in self.segments {
    match segment {
      Static(text) => {
        if index >= path_segments.length() || path_segments[index] != text {
          return None
        }
        index += 1
      }
      Param(name) => {
        if index >= path_segments.length() ||
          has_control_char(path_segments[index]) {
          return None
        }
        params.push((name, Single(path_segments[index])))
        index += 1
      }
      Rest(name) => {
        let rest = path_segments[index:]
        for part in rest {
          if has_control_char(part) {
            return None
          }
        }
        params.push((name, Rest(rest.to_owned())))
        index = path_segments.length()
      }
    }
  }
  if index != path_segments.length() {
    return None
  }
  Some({ params, })
}

///|
fn segment_rank(segment : Segment?) -> Int32 {
  match segment {
    Some(Static(_)) => 3
    Some(Param(_)) => 2
    Some(Rest(_)) => 1
    None => 0
  }
}

///|
/// Specificity comparison (SPEC C-02): per segment static > param >
/// rest, and a pattern that ends exactly beats one continuing with
/// rest. Negative means `a` is more specific. Static text and param
/// names do not affect the order.
pub fn RoutePattern::compare_specificity(
  a : RoutePattern,
  b : RoutePattern,
) -> Int32 {
  let length = if a.segments.length() > b.segments.length() {
    a.segments.length()
  } else {
    b.segments.length()
  }
  for i in 0..<length {
    let a_segment = if i < a.segments.length() {
      Some(a.segments[i])
    } else {
      None
    }
    let b_segment = if i < b.segments.length() {
      Some(b.segments[i])
    } else {
      None
    }
    match (a_segment, b_segment) {
      (None, Some(Rest(_))) => return -1
      (Some(Rest(_)), None) => return 1
      _ => {
        let diff = segment_rank(b_segment) - segment_rank(a_segment)
        if diff != 0 {
          return diff
        }
      }
    }
  }
  0
}

///|
/// A registration-ordered set of patterns with values. Matching picks
/// the most specific pattern; ties keep registration order (C-02).
pub struct Router[T] {
  entries : Array[(RoutePattern, T)]
}

///|
pub fn[T] Router::new() -> Router[T] {
  { entries: [], }
}

///|
pub fn[T] Router::add(
  self : Router[T],
  pattern : RoutePattern,
  value : T,
) -> Unit {
  self.entries.push((pattern, value))
}

///|
/// Every matching entry, most specific first, registration order as
/// the tie-break. Backend dispatch uses this to tell a bound path
/// with an unbound method from an unbound path (SPEC B-03).
pub fn[T] Router::candidates(
  self : Router[T],
  path : String,
) -> Array[(T, RouteMatch)] {
  let matched : Array[(Int32, RoutePattern, T, RouteMatch)] = []
  for i, (pattern, value) in self.entries {
    if pattern.match_path(path) is Some(route_match) {
      matched.push((i, pattern, value, route_match))
    }
  }
  matched.sort_by(fn(a, b) {
    let by_specificity = RoutePattern::compare_specificity(a.1, b.1)
    if by_specificity != 0 {
      by_specificity
    } else {
      a.0 - b.0
    }
  })
  matched.map(fn(entry) { (entry.2, entry.3) })
}

///|
pub fn[T] Router::match_path(
  self : Router[T],
  path : String,
) -> (T, RouteMatch)? {
  let candidates = self.candidates(path)
  if candidates.is_empty() {
    None
  } else {
    Some(candidates[0])
  }
}
