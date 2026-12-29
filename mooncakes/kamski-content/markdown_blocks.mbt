///|
/// Block-level markdown rendering. Blocks are separated by blank
/// lines; lists, tables, blockquotes, and fenced code consume their
/// consecutive lines.
fn heading_level(line : String) -> Int32 {
  let chars = line.to_array()
  let mut level = 0
  while level < chars.length() && chars[level] == '#' {
    level += 1
  }
  if level >= 1 &&
    level <= 6 &&
    level < chars.length() &&
    chars[level] == ' ' {
    level
  } else {
    0
  }
}

///|
fn is_hr(line : String) -> Bool {
  let trimmed = trim_ws(line)
  ["---", "***", "___"].contains(trimmed) ||
  ((trimmed.length() > 3 && trimmed.all(fn(c) { c == '-' })) ||
    (trimmed.length() > 3 && trimmed.all(fn(c) { c == '*' })))
}

///|
fn list_item(line : String) -> (Bool, String)? {
  let trimmed = line
  let chars = trimmed.to_array()
  let mut indent = 0
  while indent < chars.length() && chars[indent] == ' ' {
    indent += 1
  }
  if indent > 3 {
    return None
  }
  let rest = trimmed[indent:].to_owned()
  if rest.has_prefix("- ") || rest.has_prefix("* ") || rest.has_prefix("+ ") {
    return Some((false, rest[2:].to_owned()))
  }
  // Ordered: digits, then . or ), then a space.
  let rest_chars = rest.to_array()
  let mut digits = 0
  while digits < rest_chars.length() && rest_chars[digits].is_ascii_digit() {
    digits += 1
  }
  if digits > 0 &&
    digits + 1 < rest_chars.length() &&
    (rest_chars[digits] == '.' || rest_chars[digits] == ')') &&
    rest_chars[digits + 1] == ' ' {
    return Some((true, rest[digits + 2:].to_owned()))
  }
  None
}

///|
fn table_cells(line : String) -> Array[String] {
  let trimmed = trim_ws(line)
  let inner = if trimmed.has_prefix("|") {
    trimmed[1:].to_owned()
  } else {
    trimmed
  }
  let inner = if inner.has_suffix("|") {
    inner[0:inner.length() - 1].to_owned()
  } else {
    inner
  }
  split_char(inner, '|').map(trim_ws)
}

///|
fn is_table_separator(line : String) -> Bool {
  let cells = table_cells(line)
  !cells.is_empty() &&
  cells.all(fn(cell) {
    let stripped = cell.replace(old=":", new="")
    stripped.length() >= 1 && stripped.all(fn(c) { c == '-' })
  })
}

///|
fn table_alignment(cell : String) -> String {
  let left = cell.has_prefix(":")
  let right = cell.has_suffix(":")
  if left && right {
    "center"
  } else if right {
    "right"
  } else if left {
    "left"
  } else {
    ""
  }
}

///|
/// Renders markdown to HTML under the collection's raw-HTML
/// declaration. The seam for a different renderer is the collection
/// declaration itself: callers that need another renderer render the
/// body themselves and do not call this.
pub fn render_markdown(body : String, allow_raw_html~ : Bool = false) -> String {
  let lines = split_lines(body)
  // Footnote definitions are collected first so references resolve.
  let footnote_defs : Array[(String, String)] = []
  let kept : Array[String] = []
  for line in lines {
    let trimmed = trim_ws(line)
    if trimmed.has_prefix("[^") {
      match trimmed.find("]:") {
        Some(at) if at > 2 => {
          footnote_defs.push((
            trimmed[2:at].to_owned(),
            trim_ws(trimmed[at + 2:].to_owned()),
          ))
          continue
        }
        _ => ()
      }
    }
    kept.push(line)
  }
  let state : InlineState = {
    allow_raw_html,
    footnotes: footnote_defs.map(fn(def) { def.0 }),
  }
  let out : Array[String] = []
  let mut i = 0
  while i < kept.length() {
    let line = kept[i]
    let trimmed = trim_ws(line)
    if trimmed.is_empty() {
      i += 1
      continue
    }
    if trimmed.has_prefix("```") {
      let language = trim_ws(trimmed[3:].to_owned())
      let code : Array[String] = []
      i += 1
      while i < kept.length() && !trim_ws(kept[i]).has_prefix("```") {
        code.push(kept[i])
        i += 1
      }
      i += 1
      let class = if language.is_empty() {
        ""
      } else {
        " class=\"language-" + escape_attr(language) + "\""
      }
      out.push(
        "<pre><code" + class + ">" + escape_text(code.join("\n")) + "\n</code></pre>",
      )
      continue
    }
    let level = heading_level(trimmed)
    if level > 0 {
      let text = trim_ws(trimmed[level:].to_owned())
      out.push(
        "<h\{level}>" + render_inline(text, state) + "</h\{level}>",
      )
      i += 1
      continue
    }
    if is_hr(trimmed) {
      out.push("<hr>")
      i += 1
      continue
    }
    if trimmed.has_prefix(">") {
      let quoted : Array[String] = []
      while i < kept.length() && trim_ws(kept[i]).has_prefix(">") {
        let text = trim_ws(kept[i])
        quoted.push(trim_ws(text[1:].to_owned()))
        i += 1
      }
      out.push(
        "<blockquote><p>" +
        render_inline(quoted.join(" "), state) +
        "</p></blockquote>",
      )
      continue
    }
    // GFM table: a header row followed by a separator row.
    if trimmed.contains("|") &&
      i + 1 < kept.length() &&
      is_table_separator(kept[i + 1]) {
      let headers = table_cells(trimmed)
      let alignments = table_cells(kept[i + 1]).map(table_alignment)
      i += 2
      let rows : Array[Array[String]] = []
      while i < kept.length() &&
        !trim_ws(kept[i]).is_empty() &&
        kept[i].contains("|") {
        rows.push(table_cells(kept[i]))
        i += 1
      }
      let head = headers
        .mapi(fn(index, cell) {
          let align = if index < alignments.length() {
            alignments[index]
          } else {
            ""
          }
          let attr = if align.is_empty() {
            ""
          } else {
            " style=\"text-align:" + align + "\""
          }
          "<th" + attr + ">" + render_inline(cell, state) + "</th>"
        })
        .join("")
      let body_rows = rows
        .map(fn(row) {
          "<tr>" +
          row
            .mapi(fn(index, cell) {
              let align = if index < alignments.length() {
                alignments[index]
              } else {
                ""
              }
              let attr = if align.is_empty() {
                ""
              } else {
                " style=\"text-align:" + align + "\""
              }
              "<td" + attr + ">" + render_inline(cell, state) + "</td>"
            })
            .join("") +
          "</tr>"
        })
        .join("")
      out.push(
        "<table><thead><tr>" +
        head +
        "</tr></thead><tbody>" +
        body_rows +
        "</tbody></table>",
      )
      continue
    }
    match list_item(line) {
      Some((ordered, _)) => {
        let items : Array[String] = []
        while i < kept.length() {
          match list_item(kept[i]) {
            Some((item_ordered, text)) if item_ordered == ordered => {
              items.push(text)
              i += 1
            }
            _ => break
          }
        }
        let rendered = items
          .map(fn(text) {
            if text.has_prefix("[ ] ") {
              "<li><input type=\"checkbox\" disabled> " +
              render_inline(text[4:].to_owned(), state) +
              "</li>"
            } else if text.has_prefix("[x] ") || text.has_prefix("[X] ") {
              "<li><input type=\"checkbox\" disabled checked> " +
              render_inline(text[4:].to_owned(), state) +
              "</li>"
            } else {
              "<li>" + render_inline(text, state) + "</li>"
            }
          })
          .join("")
        let tag = if ordered { "ol" } else { "ul" }
        out.push("<" + tag + ">" + rendered + "</" + tag + ">")
        continue
      }
      None => ()
    }
    if trimmed.has_prefix("<") {
      // A raw HTML block: dropped by default (CT-05).
      let block : Array[String] = []
      while i < kept.length() && !trim_ws(kept[i]).is_empty() {
        block.push(kept[i])
        i += 1
      }
      if allow_raw_html {
        out.push(neutralize_raw_html(block.join("\n")))
      }
      continue
    }
    // Paragraph: consecutive plain lines joined with a space.
    let paragraph : Array[String] = [trimmed]
    i += 1
    while i < kept.length() {
      let next = trim_ws(kept[i])
      if next.is_empty() ||
        heading_level(next) > 0 ||
        is_hr(next) ||
        next.has_prefix(">") ||
        next.has_prefix("```") ||
        list_item(kept[i]) is Some(_) {
        break
      }
      paragraph.push(next)
      i += 1
    }
    out.push("<p>" + render_inline(paragraph.join(" "), state) + "</p>")
  }
  if !footnote_defs.is_empty() {
    let items = footnote_defs
      .map(fn(def) {
        "<li id=\"fn-" +
        escape_attr(def.0) +
        "\">" +
        render_inline(def.1, state) +
        "</li>"
      })
      .join("")
    out.push("<section class=\"footnotes\"><ol>" + items + "</ol></section>")
  }
  out.join("\n")
}
