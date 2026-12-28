/// Handler result rendering and output validation (B-06, B-12,
/// B-47). The handler's value is validated against the declared
/// output and only the validated value reaches the wire; a mismatch
/// is a 500 whose detail stays in the onError report.

///|
fn render_header_value(value : @json.Json) -> String {
  match value {
    @json.Json::String(text) => text
    @json.Json::True => "true"
    @json.Json::False => "false"
    other => other.stringify()
  }
}

///|
fn check_handler_headers(
  declared : Array[HeaderDecl],
  provided : Array[(String, String)],
) -> Result[Array[(String, String)], String] {
  let entries : Array[(String, String)] = []
  for (name, value) in provided {
    let lowered = name.to_lower()
    if entries.any(fn(entry) { entry.0 == lowered }) {
      return Err("handler returned header \{lowered} twice")
    }
    match find_in(declared, fn(decl) { decl.name == lowered }) {
      None =>
        return Err(
          "handler returned undeclared header \{lowered}; only declared response headers reach the wire",
        )
      Some(decl) =>
        match decl.schema.validate(@json.Json::string(value)) {
          Ok(validated) =>
            entries.push((lowered, render_header_value(validated)))
          Err(_) =>
            return Err(
              "handler header \{lowered} does not match its declared schema",
            )
        }
    }
  }
  for decl in declared {
    if decl.required && !entries.any(fn(entry) { entry.0 == decl.name }) {
      return Err("handler omitted required response header \{decl.name}")
    }
  }
  Ok(entries)
}

///|
fn build_response(
  state : DispatchState,
  status : Int32,
  entries : Array[(String, String)],
  body : Bytes,
  handler_response : HandlerResponse,
) -> @core.Response {
  let all = entries.copy()
  for cookie in handler_response.set_cookies {
    all.push(("set-cookie", cookie))
  }
  match @core.Response::new(status~, headers=@core.Headers::new(all), body~) {
    Ok(response) => finalize(state, response)
    Err(_) => error_response(state, 500, "internal_error")
  }
}

///|
fn render_handler_response(
  state : DispatchState,
  endpoint : Endpoint,
  handler_response : HandlerResponse,
) -> Result[(@core.Response, GateOutcome), String] {
  match handler_response.result {
    DeclaredErrorResult(status, value) => {
      let declared = match
        find_in(endpoint.errors, fn(error) { error.status == status }) {
        Some(declared) => declared
        None => return Err("handler returned undeclared error status \{status}")
      }
      let validated = match declared.schema.validate(value) {
        Ok(validated) => validated
        Err(_) =>
          return Err("declared error \{status} body does not match its schema")
      }
      let entries = match
        check_handler_headers(declared.headers, handler_response.headers) {
        Ok(entries) => entries
        Err(message) => return Err(message)
      }
      let all : Array[(String, String)] = [("content-type", "application/json")]
      for entry in entries {
        all.push(entry)
      }
      Ok(
        (
          build_response(
            state,
            status,
            all,
            @utf8.encode(validated.stringify()),
            handler_response,
          ),
          GateDeclaredError,
        ),
      )
    }
    result => {
      let entries = match
        check_handler_headers(
          endpoint.response_headers,
          handler_response.headers,
        ) {
        Ok(entries) => entries
        Err(message) => return Err(message)
      }
      let (status, content_type, body) = match (endpoint.output, result) {
        (JsonOutput(schema), JsonResult(value)) =>
          match schema.validate(value) {
            Ok(validated) =>
              (
                endpoint.status,
                Some("application/json"),
                @utf8.encode(validated.stringify()),
              )
            Err(_) =>
              return Err("handler output does not match the declared schema")
          }
        (NoContentOutput, NoContentResult) =>
          (
            if endpoint.method == @core.Method::Head {
              200
            } else {
              204
            },
            None,
            b"",
          )
        (RawOutput(media), RawResult(bytes)) =>
          (endpoint.status, Some(media), bytes)
        (CsvOutput(columns), CsvResult(rows)) =>
          match render_csv(columns, rows) {
            Some(text) =>
              (
                endpoint.status,
                Some("text/csv; charset=utf-8"),
                @utf8.encode(text),
              )
            None =>
              return Err("CSV row width does not match the declared columns")
          }
        (SseOutput(declared), SseResult(events)) => {
          let mut text = ""
          for event in events {
            match encode_sse_event(declared, event) {
              Ok(encoded) => text += encoded
              Err(issue) =>
                report_error(
                  state,
                  "sse_event_dropped",
                  "event \{event.name} dropped: \{issue.code}",
                  endpoint.status,
                )
            }
          }
          (endpoint.status, Some("text/event-stream"), @utf8.encode(text))
        }
        (SocketOutput(_), SocketResult) => (101, None, b"")
        (RedirectOutput, RedirectResult(location)) => {
          if has_control(location) ||
            location.is_empty() ||
            !((location.has_prefix("/") && !location.has_prefix("//")) ||
            location.has_prefix("https://") ||
            location.has_prefix("http://")) {
            return Err(
              "redirect location \{location} is not a path or http(s) URL",
            )
          }
          (endpoint.status, None, b"")
        }
        _ =>
          return Err(
            "handler result kind does not match the declared \{endpoint.output.kind_name()} output",
          )
      }
      let all : Array[(String, String)] = []
      match content_type {
        Some(media) => all.push(("content-type", media))
        None => ()
      }
      if endpoint.output is SseOutput(_) {
        all.push(("cache-control", "no-cache"))
      }
      if endpoint.output is SocketOutput(_) {
        all.push(("x-kamski-socket", "accepted"))
      }
      match handler_response.result {
        RedirectResult(location) => all.push(("location", location))
        _ => ()
      }
      for entry in entries {
        all.push(entry)
      }
      Ok(
        (
          build_response(state, status, all, body, handler_response),
          GateSuccess,
        ),
      )
    }
  }
}
