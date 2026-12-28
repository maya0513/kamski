/// CORS declaration from JSON (B-26, X-01).

///|
/// CORS from a JSON declaration object. Unknown keys are rejected,
/// so redeclaring derived facts (allowMethods, allowHeaders) is a
/// declaration error instead of a second source of truth (B-26, X-01).
pub fn cors_from_json(
  value : @json.Json,
) -> Result[CorsDecl, @validation.DeclarationError] {
  let fields = match value {
    @json.Json::Object(fields) => fields
    _ =>
      return Err(
        decl_error(
          "invalid_cors", "cors", "the cors declaration is not an object", "declare cors as an object with origins, credentials, exposeHeaders, maxAge",
        ),
      )
  }
  for key, _ in fields {
    if !["origins", "credentials", "exposeHeaders", "maxAge"].contains(key) {
      return Err(
        decl_error(
          "unknown_field",
          "cors",
          "unknown field \{key}; allow methods and headers are derived from the endpoint declaration",
          "remove \{key} and declare only origins, credentials, exposeHeaders, maxAge",
        ),
      )
    }
  }
  let origins = match @validation.json_field(value, "origins") {
    Some(@json.Json::Array(items)) => {
      let names : Array[String] = []
      for item in items {
        match item {
          @json.Json::String(name) => names.push(name)
          _ =>
            return Err(
              decl_error(
                "invalid_cors", "cors", "an origin is not a string", "declare origins as strings",
              ),
            )
        }
      }
      names
    }
    _ =>
      return Err(
        decl_error(
          "invalid_cors", "cors", "origins is missing or not an array", "declare origins as an array of serialized origins",
        ),
      )
  }
  let credentials = match @validation.json_field(value, "credentials") {
    Some(@json.Json::True) => true
    Some(@json.Json::False) | None => false
    _ =>
      return Err(
        decl_error(
          "invalid_cors", "cors", "credentials is not a boolean", "declare credentials as true or false",
        ),
      )
  }
  let expose_headers = match @validation.json_field(value, "exposeHeaders") {
    Some(@json.Json::Array(items)) => {
      let names : Array[String] = []
      for item in items {
        match item {
          @json.Json::String(name) => names.push(name)
          _ =>
            return Err(
              decl_error(
                "invalid_cors", "cors", "an exposed header is not a string", "declare exposeHeaders as strings",
              ),
            )
        }
      }
      names
    }
    None => []
    _ =>
      return Err(
        decl_error(
          "invalid_cors", "cors", "exposeHeaders is not an array", "declare exposeHeaders as an array of header names",
        ),
      )
  }
  let max_age_seconds = match
    json_number(@validation.json_field(value, "maxAge")) {
    Some(n) => n.to_int64()
    None => 0L
  }
  cors(origins~, credentials~, expose_headers~, max_age_seconds~)
}
