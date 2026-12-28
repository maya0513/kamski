/// Combination checks across declaration parts (B-22, B-25, B-29):
/// each part can be well-formed alone and still be a dangerous or
/// inert combination on one endpoint.

///|
fn check_combinations(
  location : String,
  method : @core.Method,
  input : InputDecl,
  output : OutputDecl,
  auth : AuthDecl,
  idempotency : IdempotencyDecl?,
  webhook : WebhookDecl?,
  cors : CorsDecl?,
  checked_response_headers : Array[HeaderDecl],
  checked_errors : Array[DeclaredError],
) -> Unit raise DeclarationRaised {
  let kinds = capability_kinds(auth)
  // Idempotency combinations (B-22).
  match idempotency {
    Some(_) => {
      if is_safe_method(method) {
        raise DeclarationRaised(
          decl_error(
            "invalid_idempotency", location, "idempotency is declared on a safe method",
            "declare idempotency on POST, PUT, PATCH, or DELETE",
          ),
        )
      }
      match output {
        RawOutput(_) | CsvOutput(_) | SseOutput(_) | SocketOutput(_) =>
          raise DeclarationRaised(
            decl_error(
              "invalid_idempotency",
              location,
              "idempotency is declared on a \{output.kind_name()} output, which cannot be stored for replay",
              "remove idempotency or declare a JSON, no-content, or redirect output",
            ),
          )
        _ => ()
      }
      if input.body_kind == MultipartBody {
        raise DeclarationRaised(
          decl_error(
            "invalid_idempotency", location, "idempotency is declared on a multipart body",
            "remove idempotency; file uploads are not replayed",
          ),
        )
      }
    }
    None => ()
  }
  // Webhook combinations (B-25).
  match webhook {
    Some(hook) => {
      match auth {
        Public => ()
        Requirements(_) =>
          raise DeclarationRaised(
            decl_error(
              "invalid_webhook", location, "a webhook endpoint declares requirements; the signature is the authentication",
              "declare the webhook endpoint Public",
            ),
          )
      }
      if is_safe_method(method) {
        raise DeclarationRaised(
          decl_error(
            "invalid_webhook", location, "a webhook is declared on a safe method",
            "declare the webhook on POST, PUT, PATCH, or DELETE",
          ),
        )
      }
      if input.body_kind == MultipartBody || input.body_kind == NoBody {
        raise DeclarationRaised(
          decl_error(
            "invalid_webhook", location, "a webhook payload must be a JSON, form, or text body",
            "declare the payload schema as the input body",
          ),
        )
      }
      match output {
        SseOutput(_) | SocketOutput(_) | CsvOutput(_) =>
          raise DeclarationRaised(
            decl_error(
              "invalid_webhook",
              location,
              "a webhook declares a \{output.kind_name()} output",
              "answer a webhook with JSON, raw, no-content, or a redirect",
            ),
          )
        _ => ()
      }
      if idempotency is Some(_) {
        raise DeclarationRaised(
          decl_error(
            "invalid_webhook", location, "idempotency is declared beside a webhook",
            "remove idempotency; the sender owns retry identity",
          ),
        )
      }
      match input.headers {
        Some(schema) =>
          for (name, _) in object_fields(schema).unwrap() {
            if name.to_lower() == hook.signature_header {
              raise DeclarationRaised(
                decl_error(
                  "invalid_webhook",
                  location,
                  "the signature header \{hook.signature_header} is redeclared as an input header",
                  "remove it from input.headers; dispatch owns it",
                ),
              )
            }
          }
        None => ()
      }
      for media in hook.media_types {
        let fits = match input.body_kind {
          JsonBody => media == "application/json" || media == "+json"
          FormBody => media == "application/x-www-form-urlencoded"
          TextBody => media == "text/plain"
          _ => false
        }
        if !fits {
          raise DeclarationRaised(
            decl_error(
              "invalid_webhook",
              location,
              "webhook media type \{media} does not fit the declared \{input.body_kind.to_string()} body",
              "align the webhook media types with the payload body kind",
            ),
          )
        }
      }
    }
    None => ()
  }
  // CORS combinations (B-26, B-27, B-29).
  match cors {
    Some(declared) => {
      if method == @core.Method::Options {
        raise DeclarationRaised(
          decl_error(
            "invalid_cors", location, "CORS is declared on an explicit OPTIONS endpoint; preflight is framework-owned",
            "remove cors from the OPTIONS endpoint",
          ),
        )
      }
      if kinds.contains("csrf") {
        raise DeclarationRaised(
          decl_error(
            "invalid_cors", location, "CORS is declared beside a CSRF requirement, which is a same-origin defense",
            "remove cors or the CSRF requirement",
          ),
        )
      }
      if kinds.contains("session") &&
        !(declared.credentials && !declared.origins.contains("*")) {
        raise DeclarationRaised(
          decl_error(
            "invalid_cors", location, "CORS beside a session requirement needs credentials with named origins",
            "declare credentials: true with named origins, or drop cors",
          ),
        )
      }
      if webhook is Some(_) || output is SocketOutput(_) {
        raise DeclarationRaised(
          decl_error(
            "invalid_cors", location, "CORS is declared beside a webhook or socket output",
            "remove cors from this endpoint",
          ),
        )
      }
      let exposable = checked_response_headers.map(fn(h) { h.name })
      for declared_error in checked_errors {
        for header in declared_error.headers {
          exposable.push(header.name)
        }
      }
      for
        framework in [
          "content-type", "retry-after", "idempotency-replayed", "x-request-id",
        ] {
        exposable.push(framework)
      }
      for name in declared.expose_headers {
        if !exposable.contains(name) {
          raise DeclarationRaised(
            decl_error(
              "invalid_cors",
              location,
              "exposed header \{name} is not a declared response, declared error, or framework header",
              "declare \{name} in responseHeaders or stop exposing it",
            ),
          )
        }
      }
    }
    None => ()
  }
  ()
}
