/// Declaration introspection (B-53). The registered declaration is
/// read back as plain data: generated clients, OpenAPI, and audits
/// consume this and nothing else, so no parallel metadata exists to
/// drift. Live stores and callbacks never cross; a store is its
/// scope, a key function is its kind.

///|
fn schema_description_json(schema : @validation.Schema?) -> @json.Json {
  match schema {
    Some(declared) => declared.description().unwrap_or(@json.Json::null())
    None => @json.Json::null()
  }
}

///|
fn header_decl_json(decl : HeaderDecl) -> @json.Json {
  @validation.json_object([
    ("name", @json.Json::string(decl.name)),
    ("schema", decl.schema.description().unwrap_or(@json.Json::null())),
    ("required", @json.Json::boolean(decl.required)),
  ])
}

///|
pub fn Endpoint::declaration(self : Endpoint) -> @json.Json {
  let auth = match self.auth {
    Public => @validation.json_object([("kind", @json.Json::string("public"))])
    Requirements(runners) =>
      @validation.json_object([
        ("kind", @json.Json::string("requirements")),
        (
          "requirements",
          @json.Json::array(
            runners.map(fn(runner) {
              @validation.json_object([
                ("name", @json.Json::string(runner.declaration.name)),
                (
                  "provides",
                  @json.Json::array(
                    runner.declaration.provides.map(fn(capability) {
                      @json.Json::string(capability.kind)
                    }),
                  ),
                ),
                (
                  "requires",
                  @json.Json::array(
                    runner.declaration.requires.map(fn(needed) {
                      @json.Json::string(needed.kind())
                    }),
                  ),
                ),
                (
                  "storeScopes",
                  @json.Json::array(
                    runner.store_scopes.map(fn(entry) {
                      @validation.json_object([
                        ("name", @json.Json::string(entry.0)),
                        ("scope", @json.Json::string(entry.1.to_string())),
                      ])
                    }),
                  ),
                ),
              ])
            }),
          ),
        ),
      ])
  }
  let output = match self.output {
    JsonOutput(schema) =>
      @validation.json_object([
        ("kind", @json.Json::string("json")),
        ("schema", schema.description().unwrap_or(@json.Json::null())),
      ])
    RawOutput(media) =>
      @validation.json_object([
        ("kind", @json.Json::string("raw")),
        ("mediaType", @json.Json::string(media)),
      ])
    CsvOutput(columns) =>
      @validation.json_object([
        ("kind", @json.Json::string("csv")),
        (
          "columns",
          @json.Json::array(columns.map(fn(c) { @json.Json::string(c) })),
        ),
      ])
    SseOutput(events) =>
      @validation.json_object([
        ("kind", @json.Json::string("sse")),
        (
          "events",
          @json.Json::array(
            events.map(fn(event) {
              @validation.json_object([
                ("name", @json.Json::string(event.0)),
                ("schema", event.1.description().unwrap_or(@json.Json::null())),
              ])
            }),
          ),
        ),
      ])
    SocketOutput(schema) =>
      @validation.json_object([
        ("kind", @json.Json::string("socket")),
        ("schema", schema.description().unwrap_or(@json.Json::null())),
      ])
    NoContentOutput =>
      @validation.json_object([("kind", @json.Json::string("no_content"))])
    RedirectOutput =>
      @validation.json_object([("kind", @json.Json::string("redirect"))])
  }
  let pairs : Array[(String, @json.Json)] = [
    ("method", @json.Json::string(self.method.to_string())),
    ("path", @json.Json::string(self.pattern.source())),
    ("status", @json.Json::number(self.status.to_double())),
    (
      "input",
      @validation.json_object([
        ("params", schema_description_json(self.input.params)),
        ("query", schema_description_json(self.input.query)),
        ("headers", schema_description_json(self.input.headers)),
        ("bodyKind", @json.Json::string(self.input.body_kind.to_string())),
        ("body", schema_description_json(self.input.body)),
      ]),
    ),
    ("output", output),
    ("auth", auth),
    (
      "errors",
      @json.Json::array(
        self.errors.map(fn(declared) {
          @validation.json_object([
            ("status", @json.Json::number(declared.status.to_double())),
            (
              "schema",
              declared.schema.description().unwrap_or(@json.Json::null()),
            ),
            (
              "headers",
              @json.Json::array(declared.headers.map(header_decl_json)),
            ),
          ])
        }),
      ),
    ),
    (
      "responseHeaders",
      @json.Json::array(self.response_headers.map(header_decl_json)),
    ),
    (
      "rateLimits",
      @json.Json::array(
        self.rate_limits.map(fn(limit) {
          let pairs : Array[(String, @json.Json)] = [
            ("limit", @json.Json::number(limit.limit.to_double())),
            (
              "windowSeconds",
              @json.Json::number(limit.window_seconds.to_double()),
            ),
            ("key", @json.Json::string(limit.key.kind_name())),
            ("counting", @json.Json::string(limit.counting.to_string())),
            ("resetOnSuccess", @json.Json::boolean(limit.reset_on_success)),
            ("storeScope", @json.Json::string(limit.store.scope().to_string())),
          ]
          match limit.key {
            IpKey(missing) =>
              pairs.push(
                (
                  "onMissingIp",
                  @json.Json::string(
                    match missing {
                      RejectMissingIp => "reject"
                      SharedBucket => "shared"
                    },
                  ),
                ),
              )
            _ => ()
          }
          @validation.json_object(pairs)
        }),
      ),
    ),
    ("maxBodyBytes", @json.Json::number(self.max_body_bytes.to_double())),
  ]
  match self.idempotency {
    Some(declared) =>
      pairs.push(
        (
          "idempotency",
          @validation.json_object([
            ("pendingMs", @json.Json::number(declared.pending_ms.to_double())),
            (
              "completedMs",
              @json.Json::number(declared.completed_ms.to_double()),
            ),
            (
              "maxResponseBytes",
              @json.Json::number(declared.max_response_bytes.to_double()),
            ),
            (
              "storeScope",
              @json.Json::string(declared.store.scope().to_string()),
            ),
          ]),
        ),
      )
    None => ()
  }
  match self.webhook {
    Some(hook) =>
      pairs.push(
        (
          "webhook",
          @validation.json_object([
            ("signatureHeader", @json.Json::string(hook.signature_header)),
            (
              "mediaTypes",
              @json.Json::array(
                hook.media_types.map(fn(m) { @json.Json::string(m) }),
              ),
            ),
          ]),
        ),
      )
    None => ()
  }
  match self.cors {
    Some(declared) =>
      pairs.push(
        (
          "cors",
          @validation.json_object([
            (
              "origins",
              @json.Json::array(
                declared.origins.map(fn(o) { @json.Json::string(o) }),
              ),
            ),
            ("credentials", @json.Json::boolean(declared.credentials)),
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
            (
              "allowMethods",
              @json.Json::array([@json.Json::string(self.method.to_string())]),
            ),
            (
              "allowHeaders",
              @json.Json::array(
                derived_allow_headers(self).map(fn(h) { @json.Json::string(h) }),
              ),
            ),
          ]),
        ),
      )
    None => ()
  }
  @validation.json_object(pairs)
}

///|
pub fn Router::declarations(self : Router) -> @json.Json {
  @json.Json::array(self.endpoints.map(fn(endpoint) { endpoint.declaration() }))
}

///|
/// Whether a generated client can carry this endpoint. SSE, socket,
/// and webhook endpoints are refused by kind, never approximated
/// (B-53, F-24).
pub fn check_client_expressible(
  declaration : @json.Json,
) -> Result[Unit, @validation.DeclarationError] {
  let output_kind = json_string(
    @validation.json_field(
      @validation.json_field(declaration, "output").unwrap_or(
        @json.Json::null(),
      ),
      "kind",
    ),
  )
  match output_kind {
    Some("sse") | Some("socket") =>
      Err(
        decl_error(
          "client_inexpressible",
          "generated client",
          "a \{output_kind.unwrap()} output cannot be carried by a generated client",
          "call this endpoint through its streaming or socket transport",
        ),
      )
    _ =>
      match @validation.json_field(declaration, "webhook") {
        Some(_) =>
          Err(
            decl_error(
              "client_inexpressible", "generated client", "a webhook endpoint cannot be called by a generated client; the secret stays server-side",
              "remove the webhook endpoint from client generation",
            ),
          )
        None => Ok(())
      }
  }
}
