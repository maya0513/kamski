///|
/// The default markdown renderer (SPEC CT-05): a self-contained GFM
/// subset — headings, paragraphs, lists including task lists,
/// blockquotes, fenced code, tables, strikethrough, and footnotes —
/// with no JavaScript library dependency. It renders author-trusted
/// markdown only. Raw HTML is dropped unless the collection declares
/// otherwise, and javascript:, vbscript:, and data: link and image
/// destinations are neutralized either way. That removal is limited
/// and is not a sanitizer guarantee; byte compatibility with any
/// other renderer is not claimed.

///|
/// Whether a link destination may be emitted. Only http, https,
/// mailto, tel, fragments, and relative references survive; every
/// other scheme is neutralized, named or not.
fn safe_destination(raw : String) -> String {
  let trimmed = trim_ws(raw)
  let compact = trimmed
    .to_array()
    .filter(fn(c) { !c.is_control() && c != ' ' })
  let text = String::from_array(compact[:])
  match text.find(":") {
    None => trimmed
    Some(at) => {
      let scheme = text[0:at].to_owned().to_lower()
      let before_slash = match text.find("/") {
        Some(slash) => at < slash
        None => true
      }
      if !before_slash {
        trimmed
      } else if ["http", "https", "mailto", "tel"].contains(scheme) {
        trimmed
      } else {
        "#"
      }
    }
  }
}

///|
fn neutralize_raw_html(html : String) -> String {
  // Even declared raw HTML does not carry dangerous destinations.
  let lowered = html.to_lower()
  let mut out = html
  for scheme in ["javascript:", "vbscript:", "data:"] {
    if lowered.contains(scheme) {
      out = out.replace(old=scheme, new="#")
      out = out.replace(old=scheme.to_upper(), new="#")
    }
  }
  out
}

///|
priv struct InlineState {
  allow_raw_html : Bool
  footnotes : Array[String]
}

///|
/// Renders inline markup. Code spans are literal; emphasis, strong,
/// strikethrough, links, images, and footnote references nest.
fn render_inline(text : String, state : InlineState) -> String {
  let chars = text.to_array()
  let out : Array[String] = []
  let mut i = 0
  while i < chars.length() {
    let c = chars[i]
    if c == '`' {
      let mut j = i + 1
      while j < chars.length() && chars[j] != '`' {
        j += 1
      }
      if j < chars.length() {
        out.push(
          "<code>" +
          escape_text(String::from_array(chars[i + 1:j])) +
          "</code>",
        )
        i = j + 1
        continue
      }
    }
    if c == '!' && i + 1 < chars.length() && chars[i + 1] == '[' {
      match parse_link(chars, i + 1) {
        Some((label, destination, next)) => {
          out.push(
            "<img src=\"" +
            escape_attr(safe_destination(destination)) +
            "\" alt=\"" +
            escape_attr(label) +
            "\">",
          )
          i = next
          continue
        }
        None => ()
      }
    }
    if c == '[' {
      // Footnote reference [^id].
      if i + 1 < chars.length() && chars[i + 1] == '^' {
        let mut j = i + 2
        while j < chars.length() && chars[j] != ']' {
          j += 1
        }
        if j < chars.length() && j > i + 2 {
          let id = String::from_array(chars[i + 2:j])
          if state.footnotes.contains(id) {
            out.push(
              "<sup><a href=\"#fn-" +
              escape_attr(id) +
              "\" id=\"fnref-" +
              escape_attr(id) +
              "\">" +
              escape_text(id) +
              "</a></sup>",
            )
            i = j + 1
            continue
          }
        }
      }
      match parse_link(chars, i) {
        Some((label, destination, next)) => {
          out.push(
            "<a href=\"" +
            escape_attr(safe_destination(destination)) +
            "\">" +
            render_inline(label, state) +
            "</a>",
          )
          i = next
          continue
        }
        None => ()
      }
    }
    if c == '*' || c == '_' {
      let doubled = i + 1 < chars.length() && chars[i + 1] == c
      let marker = if doubled { 2 } else { 1 }
      let mut j = i + marker
      let mut found = -1
      while j + marker <= chars.length() {
        if chars[j] == c && (!doubled || chars[j + 1] == c) && j > i + marker {
          found = j
          break
        }
        j += 1
      }
      if found >= 0 {
        let inner = render_inline(
          String::from_array(chars[i + marker:found]),
          state,
        )
        out.push(
          if doubled {
            "<strong>" + inner + "</strong>"
          } else {
            "<em>" + inner + "</em>"
          },
        )
        i = found + marker
        continue
      }
    }
    if c == '~' && i + 1 < chars.length() && chars[i + 1] == '~' {
      let mut j = i + 2
      let mut found = -1
      while j + 2 <= chars.length() {
        if chars[j] == '~' && chars[j + 1] == '~' && j > i + 2 {
          found = j
          break
        }
        j += 1
      }
      if found >= 0 {
        out.push(
          "<del>" +
          render_inline(String::from_array(chars[i + 2:found]), state) +
          "</del>",
        )
        i = found + 2
        continue
      }
    }
    if c == '<' {
      // Raw HTML inline: dropped by default, passed through only
      // when the collection declared it.
      let mut j = i + 1
      while j < chars.length() && chars[j] != '>' {
        j += 1
      }
      if j < chars.length() && j > i + 1 {
        if state.allow_raw_html {
          out.push(
            neutralize_raw_html(String::from_array(chars[i:j + 1])),
          )
        }
        i = j + 1
        continue
      }
    }
    out.push(escape_text(c.to_string()))
    i += 1
  }
  out.join("")
}

///|
/// Parses [label](destination "title") starting at the '['.
/// Returns label, destination, and the index past the closing paren.
fn parse_link(
  chars : Array[Char],
  start : Int32,
) -> (String, String, Int32)? {
  let mut depth = 0
  let mut close = -1
  let mut i = start
  while i < chars.length() {
    if chars[i] == '[' {
      depth += 1
    } else if chars[i] == ']' {
      depth -= 1
      if depth == 0 {
        close = i
        break
      }
    }
    i += 1
  }
  if close < 0 || close + 1 >= chars.length() || chars[close + 1] != '(' {
    return None
  }
  let mut end = close + 2
  let mut parens = 1
  while end < chars.length() {
    if chars[end] == '(' {
      parens += 1
    } else if chars[end] == ')' {
      parens -= 1
      if parens == 0 {
        break
      }
    }
    end += 1
  }
  if end >= chars.length() {
    return None
  }
  let inside = trim_ws(String::from_array(chars[close + 2:end]))
  let destination = match inside.find(" ") {
    Some(at) => inside[0:at].to_owned()
    None => inside
  }
  let destination = if destination.has_prefix("<") &&
    destination.has_suffix(">") {
    destination[1:destination.length() - 1].to_owned()
  } else {
    destination
  }
  Some((String::from_array(chars[start + 1:close]), destination, end + 1))
}
