/// The OpenAPI document from the router's declarations (B-30).

///|
/// Generates the OpenAPI document from the router's declarations.
pub fn Router::openapi(
  self : Router,
  title~ : String,
  version~ : String,
) -> @json.Json {
  let paths : Array[(String, Array[(String, @json.Json)])] = []
  for endpoint in self.endpoints {
    let path = openapi_path(endpoint.pattern)
    let operation = (
      endpoint.method.to_string().to_lower(),
      operation_json(endpoint),
    )
    match find_in(paths, fn(entry) { entry.0 == path }) {
      Some((_, operations)) => operations.push(operation)
      None => paths.push((path, [operation]))
    }
  }
  // Preflight operations where CORS is declared and no explicit
  // OPTIONS endpoint binds the path (B-30).
  for endpoint in self.endpoints {
    match endpoint.cors {
      Some(_) => {
        let path = openapi_path(endpoint.pattern)
        let has_options = self.endpoints.any(fn(other) {
          other.method == @core.Method::Options &&
          openapi_path(other.pattern) == path
        })
        if !has_options {
          match find_in(paths, fn(entry) { entry.0 == path }) {
            Some((_, operations)) =>
              if !operations.any(fn(op) { op.0 == "options" }) {
                operations.push(
                  (
                    "options",
                    @validation.json_object([
                      (
                        "responses",
                        @validation.json_object([
                          (
                            "204",
                            @validation.json_object([
                              (
                                "description",
                                @json.Json::string("CORS preflight"),
                              ),
                            ]),
                          ),
                          ("403", error_response_json(["cors_forbidden"])),
                        ]),
                      ),
                      ("x-kamski-cors-preflight", @json.Json::boolean(true)),
                    ]),
                  ),
                )
              }
            None => ()
          }
        }
      }
      None => ()
    }
  }
  let schemes : Array[(String, @json.Json)] = []
  if self.endpoints.any(fn(endpoint) {
      capability_kinds(endpoint.auth).contains("session")
    }) {
    schemes.push(
      (
        "sessionCookie",
        @validation.json_object([
          ("type", @json.Json::string("apiKey")),
          ("in", @json.Json::string("cookie")),
          ("name", @json.Json::string("kamski_session")),
        ]),
      ),
    )
  }
  match find_in(self.endpoints, fn(endpoint) { endpoint.webhook is Some(_) }) {
    Some(endpoint) =>
      schemes.push(
        (
          "webhookSignature",
          @validation.json_object([
            ("type", @json.Json::string("apiKey")),
            ("in", @json.Json::string("header")),
            (
              "name",
              @json.Json::string(endpoint.webhook.unwrap().signature_header),
            ),
          ]),
        ),
      )
    None => ()
  }
  let pairs : Array[(String, @json.Json)] = [
    ("openapi", @json.Json::string("3.1.0")),
    (
      "info",
      @validation.json_object([
        ("title", @json.Json::string(title)),
        ("version", @json.Json::string(version)),
      ]),
    ),
    (
      "paths",
      @validation.json_object(
        paths.map(fn(entry) { (entry.0, @validation.json_object(entry.1)) }),
      ),
    ),
  ]
  if !schemes.is_empty() {
    pairs.push(
      (
        "components",
        @validation.json_object([
          ("securitySchemes", @validation.json_object(schemes)),
        ]),
      ),
    )
  }
  @validation.json_object(pairs)
}
