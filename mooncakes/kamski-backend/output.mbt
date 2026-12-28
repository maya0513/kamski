/// Output rendering the core owns (B-13..B-16, B-23, B-47): CSV
/// escaping with formula-injection defense, SSE encoding with
/// per-event validation, and socket message validation. Streaming
/// and frame execution belong to the transport; the encoding and
/// the verdicts do not.

///|
fn csv_cell(cell : String) -> String {
  let mut value = cell
  let stripped = trim(value)
  if !stripped.is_empty() && "=+-@".contains(stripped[0:1].to_owned()) {
    // Formula injection: a cell a spreadsheet would evaluate is
    // neutralized with a leading apostrophe (B-14).
    value = "'" + value
  }
  if value.contains(",") ||
    value.contains("\"") ||
    value.contains("\n") ||
    value.contains("\r") {
    let escaped_chars : Array[Char] = []
    for c in value.to_array() {
      if c == '"' {
        escaped_chars.push('"')
      }
      escaped_chars.push(c)
    }
    let escaped = String::from_array(escaped_chars)
    "\"" + escaped + "\""
  } else {
    value
  }
}

///|
/// Renders CSV rows with CRLF endings. Declared columns become the
/// header row and fix the row width; a row of the wrong width is
/// None, which dispatch answers as an output failure.
pub fn render_csv(
  columns : Array[String],
  rows : Array[Array[String]],
) -> String? {
  let lines : Array[String] = []
  if !columns.is_empty() {
    lines.push(columns.map(csv_cell).join(","))
  }
  for row in rows {
    if !columns.is_empty() && row.length() != columns.length() {
      return None
    }
    lines.push(row.map(csv_cell).join(","))
  }
  if lines.is_empty() {
    Some("")
  } else {
    Some(lines.join("\r\n") + "\r\n")
  }
}

///|
/// Validates one SSE event against the declared events and encodes
/// it, or returns the issue that drops it (B-15). Invalid events are
/// dropped by dispatch, never sent half-formed.
pub fn encode_sse_event(
  declared : Array[(String, @validation.Schema)],
  event : SseEvent,
) -> Result[String, @validation.Issue] {
  fn issue(
    code : String,
    params : Array[(String, @json.Json)],
  ) -> @validation.Issue {
    {
      path: [],
      code,
      message: @validation.validation_message(code, params).unwrap_or(code),
      params,
    }
  }

  if event.name.is_empty() || has_control(event.name) {
    return Err(
      issue("invalid_event_name", [("event", @json.Json::string(event.name))]),
    )
  }
  let schema = match find_in(declared, fn(entry) { entry.0 == event.name }) {
    Some((_, schema)) => schema
    None =>
      return Err(
        issue("undeclared_event", [("event", @json.Json::string(event.name))]),
      )
  }
  match event.retry_ms {
    Some(retry) if retry < 0L =>
      return Err(
        issue("invalid_retry", [
          ("retry", @json.Json::number(retry.to_double())),
        ]),
      )
    _ => ()
  }
  match event.id {
    Some(id) if has_control(id) =>
      return Err(
        issue("not_an_event", [("event", @json.Json::string(event.name))]),
      )
    _ => ()
  }
  let data = match schema.validate(event.data) {
    Ok(value) => value
    Err(issues) =>
      return Err(
        if issues.is_empty() {
          issue("not_an_event", [("event", @json.Json::string(event.name))])
        } else {
          issues[0]
        },
      )
  }
  let mut encoded = "event: " + event.name + "\n"
  match event.id {
    Some(id) => encoded += "id: " + id + "\n"
    None => ()
  }
  match event.retry_ms {
    Some(retry) => encoded += "retry: \{retry}\n"
    None => ()
  }
  for line in split_char(data.stringify(), '\n') {
    encoded += "data: " + line + "\n"
  }
  encoded += "\n"
  Ok(encoded)
}

///|
/// Validates one socket message against the declared message schema
/// (B-16). The frame codec is the transport's; the verdict is here.
pub fn validate_socket_message(
  schema : @validation.Schema,
  text : String,
) -> Result[@json.Json, Array[@validation.Issue]] {
  let parsed = @json.parse(text) catch {
    _ =>
      return Err([
        {
          path: [],
          code: "invalid_json",
          message: @validation.validation_message("invalid_json", []).unwrap_or(
            "invalid_json",
          ),
          params: [],
        },
      ])
  }
  schema.validate(parsed)
}

///|
/// Whether a request is a socket upgrade attempt (B-16).
pub fn is_socket_upgrade(request : @core.Request) -> Bool {
  let upgrade = request.headers.get("upgrade").unwrap_or("").to_lower()
  let connection = request.headers.get("connection").unwrap_or("").to_lower()
  upgrade == "websocket" && connection.contains("upgrade")
}
