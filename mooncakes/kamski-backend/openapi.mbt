/// OpenAPI 3.1 generation from the same declarations dispatch reads
/// (B-30). Framework responses listed for an operation are exactly
/// the ones dispatch can answer for that declaration (B-31): nothing
/// listed that cannot happen, nothing that can happen unlisted.

///|
fn openapi_path(pattern : @core.RoutePattern) -> String {
  let parts = split_char(pattern.source(), '/').map(fn(segment) {
    if segment.has_prefix("[...") && segment.has_suffix("]") {
      "{" + segment[4:segment.length() - 1].to_owned() + "}"
    } else if segment.has_prefix("[") && segment.has_suffix("]") {
      "{" + segment[1:segment.length() - 1].to_owned() + "}"
    } else {
      segment
    }
  })
  parts.join("/")
}

///|
fn json_schema_of(schema : @validation.Schema) -> @json.Json {
  schema.json_schema().unwrap_or(@validation.json_object([]))
}

///|
fn parameter_json(
  name : String,
  location : String,
  schema : @validation.Schema,
  required : Bool,
  rest : Bool,
) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = [
    ("name", @json.Json::string(name)),
    ("in", @json.Json::string(location)),
    ("required", @json.Json::boolean(required)),
    ("schema", json_schema_of(schema)),
  ]
  if rest {
    pairs.push(("x-kamski-rest", @json.Json::boolean(true)))
  }
  @validation.json_object(pairs)
}

///|
fn error_body_schema(codes : Array[String]) -> @json.Json {
  @validation.json_object([
    ("type", @json.Json::string("object")),
    (
      "properties",
      @validation.json_object([
        (
          "error",
          @validation.json_object([
            ("type", @json.Json::string("string")),
            (
              "enum",
              @json.Json::array(codes.map(fn(c) { @json.Json::string(c) })),
            ),
          ]),
        ),
        (
          "issues",
          @validation.json_object([
            ("type", @json.Json::string("array")),
            (
              "items",
              @validation.json_object([("type", @json.Json::string("object"))]),
            ),
          ]),
        ),
      ]),
    ),
    ("required", @json.Json::array([@json.Json::string("error")])),
  ])
}

///|
fn error_response_json(codes : Array[String]) -> @json.Json {
  @validation.json_object([
    ("description", @json.Json::string(codes.join(", "))),
    (
      "content",
      @validation.json_object([
        (
          "application/json",
          @validation.json_object([("schema", error_body_schema(codes))]),
        ),
      ]),
    ),
  ])
}

///|
fn framework_responses(endpoint : Endpoint) -> Array[(String, @json.Json)] {
  let by_status : Array[(Int32, Array[String])] = []
  fn add(status : Int32, code : String) -> Unit {
    match find_in(by_status, fn(entry) { entry.0 == status }) {
      Some((_, codes)) => if !codes.contains(code) { codes.push(code) }
      None => by_status.push((status, [code]))
    }
  }

  let kinds = capability_kinds(endpoint.auth)
  if kinds.contains("session") {
    add(401, "unauthorized")
  }
  if kinds.contains("csrf") {
    add(403, "csrf_failed")
  }
  if kinds.contains("role") {
    add(403, "forbidden")
  }
  if endpoint.cors is Some(_) {
    add(403, "cors_forbidden")
  }
  if endpoint.output is SocketOutput(_) {
    add(403, "cors_forbidden")
    add(426, "upgrade_required")
  }
  let has_input = endpoint.input.params is Some(_) ||
    endpoint.input.query is Some(_) ||
    endpoint.input.headers is Some(_) ||
    endpoint.input.body is Some(_)
  if has_input {
    add(400, "validation_failed")
  }
  match endpoint.input.body_kind {
    JsonBody => add(400, "invalid_json")
    FormBody | MultipartBody => add(400, "invalid_form_data")
    TextBody => add(400, "invalid_text")
    NoBody => add(400, "unexpected_body")
  }
  if endpoint.webhook is Some(_) {
    add(400, "webhook_signature_invalid")
  }
  match endpoint.idempotency {
    Some(_) => {
      add(400, "idempotency_key_required")
      add(400, "idempotency_key_invalid")
      add(409, "idempotency_in_progress")
      add(422, "idempotency_key_reused")
    }
    None => {
      let declares_header = match endpoint.input.headers {
        Some(schema) =>
          object_fields(schema)
          .unwrap_or([])
          .any(fn(field) { field.0.to_lower() == "idempotency-key" })
        None => false
      }
      if !declares_header {
        add(400, "idempotency_key_not_declared")
      }
    }
  }
  add(404, "not_found")
  add(413, "payload_too_large")
  if endpoint.input.body_kind != NoBody {
    add(415, "unsupported_media_type")
  }
  if !endpoint.rate_limits.is_empty() {
    add(429, "rate_limited")
  }
  add(500, "internal_error")
  by_status.map(fn(entry) { ("\{entry.0}", error_response_json(entry.1)) })
}

///|
fn success_response_json(endpoint : Endpoint) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = [
    ("description", @json.Json::string("success")),
  ]
  let content = match endpoint.output {
    JsonOutput(schema) => Some(("application/json", json_schema_of(schema)))
    RawOutput(media) =>
      Some(
        (
          media,
          @validation.json_object([
            ("type", @json.Json::string("string")),
            ("format", @json.Json::string("binary")),
          ]),
        ),
      )
    CsvOutput(_) =>
      Some(
        (
          "text/csv",
          @validation.json_object([("type", @json.Json::string("string"))]),
        ),
      )
    SseOutput(_) =>
      Some(
        (
          "text/event-stream",
          @validation.json_object([("type", @json.Json::string("string"))]),
        ),
      )
    NoContentOutput | SocketOutput(_) | RedirectOutput => None
  }
  match content {
    Some((media, schema)) =>
      pairs.push(
        (
          "content",
          @validation.json_object([
            (media, @validation.json_object([("schema", schema)])),
          ]),
        ),
      )
    None => ()
  }
  if !endpoint.response_headers.is_empty() {
    pairs.push(
      (
        "headers",
        @validation.json_object(
          endpoint.response_headers.map(fn(decl) {
            (
              decl.name,
              @validation.json_object([
                ("schema", json_schema_of(decl.schema)),
                ("required", @json.Json::boolean(decl.required)),
              ]),
            )
          }),
        ),
      ),
    )
  }
  @validation.json_object(pairs)
}
