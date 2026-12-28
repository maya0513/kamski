/// Declaration-time checking of one endpoint (B-01, X-01). Dangerous
/// or inert combinations fail here, naming the endpoint, the cause,
/// and the fix, instead of surfacing as a plausible wrong response.

///|
pub struct Endpoint {
  method : @core.Method
  pattern : @core.RoutePattern
  input : InputDecl
  output : OutputDecl
  auth : AuthDecl
  status : Int32
  errors : Array[DeclaredError]
  response_headers : Array[HeaderDecl]
  rate_limits : Array[RateLimitDecl]
  idempotency : IdempotencyDecl?
  webhook : WebhookDecl?
  cors : CorsDecl?
  max_body_bytes : Int64
  key_input_redact : Array[String]
  handler : async (HandlerContext) -> HandlerResponse
}

///|
pub fn Endpoint::method(self : Endpoint) -> @core.Method {
  self.method
}

///|
pub fn Endpoint::path(self : Endpoint) -> String {
  self.pattern.source()
}

///|
fn endpoint_location(method : @core.Method, path : String) -> String {
  "endpoint " + method.to_string() + " " + path
}

///|
fn is_safe_method(method : @core.Method) -> Bool {
  method == @core.Method::Get ||
  method == @core.Method::Head ||
  method == @core.Method::Options
}

///|
fn endpoint_checked(
  method~ : @core.Method,
  path~ : String,
  input~ : InputDecl,
  output~ : OutputDecl,
  auth~ : AuthDecl,
  handler~ : async (HandlerContext) -> HandlerResponse,
  status~ : Int32 = 200,
  errors~ : Array[DeclaredError] = [],
  response_headers~ : Array[HeaderDecl] = [],
  rate_limits~ : Array[RateLimitDecl] = [],
  idempotency~ : IdempotencyDecl? = None,
  webhook~ : WebhookDecl? = None,
  cors~ : CorsDecl? = None,
  max_body_bytes~ : Int64 = 1048576L,
  key_input_redact~ : Array[String] = [],
) -> Endpoint raise DeclarationRaised {
  let location = endpoint_location(method, path)
  let pattern = must_decl(@core.RoutePattern::parse(path))
  if status < 100 || status > 599 || status == 205 {
    raise DeclarationRaised(
      decl_error(
        "invalid_status",
        location,
        "success status \{status} cannot be declared",
        "declare a success status other than 205",
      ),
    )
  }
  if max_body_bytes <= 0L {
    raise DeclarationRaised(
      decl_error(
        "invalid_body_limit",
        location,
        "maxBodyBytes \{max_body_bytes} is not positive",
        "declare a positive body size limit in bytes",
      ),
    )
  }
  // Auth: explicit public or a checked requirement list (B-04, C-04).
  match auth {
    Public => ()
    Requirements(runners) => {
      if runners.is_empty() {
        raise DeclarationRaised(
          decl_error(
            "implicit_public", location, "auth declares an empty requirement list, which would be an implicit public endpoint",
            "declare Public explicitly or list requirements",
          ),
        )
      }
      must_decl(
        @core.check_requirements(runners.map(fn(runner) { runner.declaration })),
      )
    }
  }
  // Input placement (B-05).
  match input.params {
    Some(schema) => check_params_schema(schema, pattern, location + " params")
    None => ()
  }
  match input.query {
    Some(schema) => {
      check_object_schema(schema, location + " query")
      check_placement(schema, location + " query", true, false)
    }
    None => ()
  }
  match input.headers {
    Some(schema) => {
      check_object_schema(schema, location + " headers")
      check_placement(schema, location + " headers", true, false)
      for (name, _) in object_fields(schema).unwrap() {
        if !is_token(name.to_lower()) {
          raise DeclarationRaised(
            decl_error(
              "invalid_header_name",
              location + " headers",
              "header name \{name} is not a valid header name",
              "declare input headers with token names",
            ),
          )
        }
      }
    }
    None => ()
  }
  match (input.body_kind, input.body) {
    (NoBody, Some(_))
    | (JsonBody, None)
    | (FormBody, None)
    | (MultipartBody, None)
    | (TextBody, None) =>
      raise DeclarationRaised(
        decl_error(
          "invalid_input", location, "body kind and body schema disagree", "build the input with json_input, form_input, multipart_input, text_input, or no_input",
        ),
      )
    (NoBody, None) => ()
    (kind, Some(schema)) => {
      if is_safe_method(method) {
        raise DeclarationRaised(
          decl_error(
            "body_on_safe_method",
            location,
            "a \{method.to_string()} endpoint declares a request body, which dispatch would never read",
            "remove the body or use an unsafe method",
          ),
        )
      }
      match kind {
        JsonBody => check_placement(schema, location + " body", false, false)
        FormBody => {
          check_object_schema(schema, location + " body")
          check_placement(schema, location + " body", true, false)
        }
        MultipartBody => {
          check_object_schema(schema, location + " body")
          check_placement(schema, location + " body", true, true)
        }
        TextBody => {
          check_described(schema, location + " body")
          if !is_string_like(schema) {
            raise DeclarationRaised(
              decl_error(
                "invalid_text_body",
                location + " body",
                "a text body schema is not string-like",
                "declare a string schema for a text body",
              ),
            )
          }
        }
        NoBody => ()
      }
    }
  }
  check_output_shape(location, method, output, status)
  if method == @core.Method::Head && !(output is NoContentOutput) {
    raise DeclarationRaised(
      decl_error(
        "invalid_head_output", location, "HEAD is declared with a body output", "declare HEAD with NoContentOutput and status 200",
      ),
    )
  }
  // Declared errors (B-12).
  let checked_errors : Array[DeclaredError] = []
  for declared in errors {
    if declared.status < 400 || declared.status > 599 {
      raise DeclarationRaised(
        decl_error(
          "invalid_declared_error",
          location,
          "declared error status \{declared.status} is not an error status",
          "declare error responses with a 4xx or 5xx status",
        ),
      )
    }
    if declared.status == status {
      raise DeclarationRaised(
        decl_error(
          "invalid_declared_error",
          location,
          "declared error status \{declared.status} equals the success status",
          "give the error its own status",
        ),
      )
    }
    if checked_errors.any(fn(other) { other.status == declared.status }) {
      raise DeclarationRaised(
        decl_error(
          "invalid_declared_error",
          location,
          "error status \{declared.status} is declared twice",
          "declare each error status once",
        ),
      )
    }
    check_placement(
      declared.schema,
      location + " error \{declared.status}",
      false,
      false,
    )
    let headers = check_header_decls(
      declared.headers,
      location + " error \{declared.status}",
    )
    checked_errors.push({ ..declared, headers, })
  }
  let checked_response_headers = check_header_decls(
    response_headers,
    location + " responseHeaders",
  )
  // Rate limit keys that need a session must have one declared.
  let kinds = capability_kinds(auth)
  for limit in rate_limits {
    match limit.key {
      SessionKey if !kinds.contains("session") =>
        raise DeclarationRaised(
          decl_error(
            "session_key_without_session", location, "a rate limit is keyed by session but no session requirement is declared",
            "declare the session requirement or key the limit differently",
          ),
        )
      _ => ()
    }
  }
  check_combinations(
    location, method, input, output, auth, idempotency, webhook, cors, checked_response_headers,
    checked_errors,
  )
  {
    method,
    pattern,
    input,
    output,
    auth,
    status,
    errors: checked_errors,
    response_headers: checked_response_headers,
    rate_limits: rate_limits.copy(),
    idempotency,
    webhook,
    cors,
    max_body_bytes,
    key_input_redact: key_input_redact.copy(),
    handler,
  }
}

///|
fn is_media_type(media : String) -> Bool {
  let parts = split_char(media.to_lower(), '/')
  parts.length() == 2 && is_token(parts[0]) && is_token(parts[1])
}

///|
/// Declares one endpoint, checking the whole declaration (B-01).
/// Output and auth are required: no implicit public endpoint, no
/// implicit output shape.
pub fn endpoint(
  method~ : @core.Method,
  path~ : String,
  input~ : InputDecl,
  output~ : OutputDecl,
  auth~ : AuthDecl,
  handler~ : async (HandlerContext) -> HandlerResponse,
  status~ : Int32 = 200,
  errors~ : Array[DeclaredError] = [],
  response_headers~ : Array[HeaderDecl] = [],
  rate_limits~ : Array[RateLimitDecl] = [],
  idempotency~ : IdempotencyDecl? = None,
  webhook~ : WebhookDecl? = None,
  cors~ : CorsDecl? = None,
  max_body_bytes~ : Int64 = 1048576L,
  key_input_redact~ : Array[String] = [],
) -> Result[Endpoint, @validation.DeclarationError] {
  run_decl(() => {
    endpoint_checked(
      method~,
      path~,
      input~,
      output~,
      auth~,
      handler~,
      status~,
      errors~,
      response_headers~,
      rate_limits~,
      idempotency~,
      webhook~,
      cors~,
      max_body_bytes~,
      key_input_redact~,
    )
  })
}
