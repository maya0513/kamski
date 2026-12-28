/// One OpenAPI operation from one endpoint declaration (B-30).

///|
fn operation_json(endpoint : Endpoint) -> @json.Json {
  let parameters : Array[@json.Json] = []
  let rest_name = endpoint.pattern.rest_name()
  match endpoint.input.params {
    Some(schema) =>
      for (name, field) in object_fields(schema).unwrap_or([]) {
        parameters.push(
          parameter_json(name, "path", field, true, Some(name) == rest_name),
        )
      }
    None =>
      for name in endpoint.pattern.param_names() {
        let schema = if Some(name) == rest_name {
          match
            @validation.array_schema(
              @validation.string_schema().unwrap_or(
                @validation.boolean_schema(),
              ),
            ) {
            Ok(schema) => schema
            Err(_) => @validation.boolean_schema()
          }
        } else {
          @validation.string_schema().unwrap_or(@validation.boolean_schema())
        }
        parameters.push(
          parameter_json(name, "path", schema, true, Some(name) == rest_name),
        )
      }
  }
  match endpoint.input.query {
    Some(schema) =>
      for (name, field) in object_fields(schema).unwrap_or([]) {
        parameters.push(
          parameter_json(name, "query", field, !field.is_optional(), false),
        )
      }
    None => ()
  }
  match endpoint.input.headers {
    Some(schema) =>
      for (name, field) in object_fields(schema).unwrap_or([]) {
        parameters.push(
          parameter_json(
            name.to_lower(),
            "header",
            field,
            !field.is_optional(),
            false,
          ),
        )
      }
    None => ()
  }
  if endpoint.idempotency is Some(_) {
    parameters.push(
      parameter_json(
        "idempotency-key",
        "header",
        @validation.string_schema(min_length=1, max_length=512).unwrap_or(
          @validation.boolean_schema(),
        ),
        true,
        false,
      ),
    )
  }
  match endpoint.webhook {
    Some(hook) =>
      parameters.push(
        parameter_json(
          hook.signature_header,
          "header",
          @validation.string_schema(min_length=1).unwrap_or(
            @validation.boolean_schema(),
          ),
          true,
          false,
        ),
      )
    None => ()
  }
  let pairs : Array[(String, @json.Json)] = []
  if !parameters.is_empty() {
    pairs.push(("parameters", @json.Json::array(parameters)))
  }
  match (endpoint.input.body_kind, endpoint.input.body) {
    (kind, Some(schema)) if kind != NoBody => {
      let media = match kind {
        JsonBody => "application/json"
        FormBody => "application/x-www-form-urlencoded"
        MultipartBody => "multipart/form-data"
        TextBody => "text/plain"
        NoBody => "application/json"
      }
      pairs.push(
        (
          "requestBody",
          @validation.json_object([
            ("required", @json.Json::boolean(true)),
            (
              "content",
              @validation.json_object([
                (
                  media,
                  @validation.json_object([("schema", json_schema_of(schema))]),
                ),
              ]),
            ),
          ]),
        ),
      )
    }
    _ => ()
  }
  let responses : Array[(String, @json.Json)] = [
    ("\{endpoint.status}", success_response_json(endpoint)),
  ]
  for declared in endpoint.errors {
    let pairs : Array[(String, @json.Json)] = [
      ("description", @json.Json::string("declared error")),
      (
        "content",
        @validation.json_object([
          (
            "application/json",
            @validation.json_object([
              ("schema", json_schema_of(declared.schema)),
            ]),
          ),
        ]),
      ),
    ]
    if !declared.headers.is_empty() {
      pairs.push(
        (
          "headers",
          @validation.json_object(
            declared.headers.map(fn(decl) {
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
    responses.push(("\{declared.status}", @validation.json_object(pairs)))
  }
  for entry in framework_responses(endpoint) {
    match find_in(responses, fn(existing) { existing.0 == entry.0 }) {
      None => responses.push(entry)
      Some((status, declared)) => {
        // A declared error and a framework response share the
        // status: both shapes are listed, neither is dropped
        // (B-31).
        let framework_codes = json_string(
          @validation.json_field(entry.1, "description"),
        ).unwrap_or("")
        let merged_pairs : Array[(String, @json.Json)] = [
          (
            "description",
            @json.Json::string("declared error; framework: " + framework_codes),
          ),
          (
            "content",
            @validation.json_object([
              (
                "application/json",
                @validation.json_object([
                  (
                    "schema",
                    @validation.json_object([
                      (
                        "oneOf",
                        @json.Json::array([
                          declared_error_schema(endpoint, status),
                          error_body_schema(
                            split_char(framework_codes, ',').map(fn(code) {
                              trim(code)
                            }),
                          ),
                        ]),
                      ),
                    ]),
                  ),
                ]),
              ),
            ]),
          ),
        ]
        // Declared error headers survive the merge (B-31).
        match @validation.json_field(declared, "headers") {
          Some(headers) => merged_pairs.push(("headers", headers))
          None => ()
        }
        let merged = @validation.json_object(merged_pairs)
        let index = responses.length()
        ignore(index)
        for i, existing in responses {
          if existing.0 == status {
            responses[i] = (status, merged)
          }
        }
      }
    }
  }
  pairs.push(("responses", @validation.json_object(responses)))
  let kinds = capability_kinds(endpoint.auth)
  let security : Array[@json.Json] = []
  if kinds.contains("session") {
    security.push(
      @validation.json_object([("sessionCookie", @json.Json::array([]))]),
    )
  }
  match endpoint.webhook {
    Some(_) => {
      security.push(
        @validation.json_object([("webhookSignature", @json.Json::array([]))]),
      )
      pairs.push(
        (
          "x-kamski-webhook",
          @validation.json_object([
            (
              "signatureHeader",
              @json.Json::string(endpoint.webhook.unwrap().signature_header),
            ),
          ]),
        ),
      )
    }
    None => ()
  }
  if !security.is_empty() {
    pairs.push(("security", @json.Json::array(security)))
  }
  match endpoint.idempotency {
    Some(declared) =>
      pairs.push(
        (
          "x-kamski-idempotency",
          @validation.json_object([
            ("pendingMs", @json.Json::number(declared.pending_ms.to_double())),
            (
              "completedMs",
              @json.Json::number(declared.completed_ms.to_double()),
            ),
          ]),
        ),
      )
    None => ()
  }
  match endpoint.cors {
    Some(declared) =>
      pairs.push(
        (
          "x-kamski-cors",
          @validation.json_object([
            (
              "origins",
              @json.Json::array(
                declared.origins.map(fn(o) { @json.Json::string(o) }),
              ),
            ),
            ("credentials", @json.Json::boolean(declared.credentials)),
            (
              "allowMethods",
              @json.Json::array([
                @json.Json::string(endpoint.method.to_string()),
              ]),
            ),
            (
              "allowHeaders",
              @json.Json::array(
                derived_allow_headers(endpoint).map(fn(h) {
                  @json.Json::string(h)
                }),
              ),
            ),
            (
              "exposeHeaders",
              @json.Json::array(
                declared.expose_headers.map(fn(h) { @json.Json::string(h) }),
              ),
            ),
            (
              "maxAgeSeconds",
              @json.Json::number(declared.max_age_seconds.to_double()),
            ),
          ]),
        ),
      )
    None => ()
  }
  @validation.json_object(pairs)
}

///|
fn declared_error_schema(endpoint : Endpoint, status : String) -> @json.Json {
  match
    find_in(endpoint.errors, fn(declared) { "\{declared.status}" == status }) {
    Some(declared) => json_schema_of(declared.schema)
    None => @validation.json_object([])
  }
}
