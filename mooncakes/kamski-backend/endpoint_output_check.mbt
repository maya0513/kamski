/// Output shape checks (B-08, B-13..B-16, B-23).

///|
fn check_output_shape(
  location : String,
  method : @core.Method,
  output : OutputDecl,
  status : Int32,
) -> Unit raise DeclarationRaised {
  match output {
    JsonOutput(schema) => {
      check_placement(schema, location + " output", false, false)
      if status == 204 {
        raise DeclarationRaised(
          decl_error(
            "invalid_status", location, "status 204 is declared with a JSON output body",
            "declare NoContentOutput for a bodyless response",
          ),
        )
      }
    }
    NoContentOutput =>
      if status != 204 && !(method == @core.Method::Head && status == 200) {
        raise DeclarationRaised(
          decl_error(
            "invalid_status",
            location,
            "a no-content output is declared with status \{status}",
            "declare status 204, or 200 for HEAD",
          ),
        )
      }
    RawOutput(media) =>
      if !is_media_type(media) {
        raise DeclarationRaised(
          decl_error(
            "invalid_media_type",
            location,
            "raw output media type \{media} is not a media type",
            "declare a media type like text/plain or application/octet-stream",
          ),
        )
      }
    CsvOutput(columns) => {
      let seen : Array[String] = []
      for column in columns {
        if column.is_empty() || seen.contains(column) {
          raise DeclarationRaised(
            decl_error(
              "invalid_csv_columns",
              location,
              "CSV column \{column} is empty or duplicated",
              "declare distinct non-empty CSV columns",
            ),
          )
        }
        seen.push(column)
      }
    }
    SseOutput(events) => {
      if events.is_empty() {
        raise DeclarationRaised(
          decl_error(
            "invalid_sse_output", location, "an SSE output declares no events", "declare at least one event name with its schema",
          ),
        )
      }
      let seen : Array[String] = []
      for (name, schema) in events {
        if name.is_empty() || has_control(name) || seen.contains(name) {
          raise DeclarationRaised(
            decl_error(
              "invalid_sse_output",
              location,
              "SSE event name \{name} is empty, duplicated, or contains control characters",
              "declare distinct event names",
            ),
          )
        }
        seen.push(name)
        check_placement(schema, location + " event " + name, false, false)
      }
    }
    SocketOutput(schema) => {
      check_placement(schema, location + " socket message", false, false)
      if status != 101 {
        raise DeclarationRaised(
          decl_error(
            "invalid_status",
            location,
            "a socket output is declared with status \{status}, but an accepted upgrade answers 101",
            "declare status 101 for a socket output",
          ),
        )
      }
    }
    RedirectOutput =>
      if status < 300 || status > 399 {
        raise DeclarationRaised(
          decl_error(
            "invalid_status",
            location,
            "a redirect output is declared with status \{status}",
            "declare a 3xx status for a redirect output",
          ),
        )
      }
  }
}
