/// Webhook verification, body reading, and combined input
/// validation stages (B-07, B-10, B-24). Failures answer with the
/// framework's stable error codes (B-52); validation issues from
/// every position arrive in one 400.

///|
priv struct ValidatedInput {
  params : @json.Json
  query : @json.Json
  headers : @json.Json
  body : @json.Json
}

///|
async fn verify_webhook(
  state : DispatchState,
  endpoint : Endpoint,
  hook : WebhookDecl,
) -> Result[@json.Json, @core.Response] {
  let signatures = state.request.headers.get_all(hook.signature_header)
  let signature = match signatures {
    [value] if !trim(value).is_empty() => value
    _ => return Err(error_response(state, 400, "webhook_signature_invalid"))
  }
  let context : WebhookContext = {
    raw_body: state.request.body,
    signature,
    headers: @core.Headers::new(state.request.headers.entries()),
    now_ms: state.ctx.now_ms,
  }
  let verified = (hook.verify)(context) catch {
    error => {
      report_error(state, "webhook_verify_failed", "\{error}", 400)
      false
    }
  }
  if !verified {
    return Err(error_response(state, 400, "webhook_signature_invalid"))
  }
  // Media type is judged only after the signature succeeds (B-24).
  let essence = media_essence(
    state.request.headers.get("content-type").unwrap_or(""),
  )
  let media_ok = hook.media_types.any(fn(declared) {
    declared == essence || (declared == "+json" && essence.has_suffix("+json"))
  })
  if !media_ok {
    return Err(error_response(state, 415, "unsupported_media_type"))
  }
  parse_declared_body(state, endpoint)
}

///|
fn read_body(
  state : DispatchState,
  endpoint : Endpoint,
) -> Result[@json.Json, @core.Response] {
  let request = state.request
  match endpoint.input.body_kind {
    NoBody =>
      if request.body.length() == 0 {
        Ok(@json.Json::null())
      } else {
        Err(error_response(state, 400, "unexpected_body"))
      }
    kind => {
      if request.body.length() > 0 {
        let essence = media_essence(
          request.headers.get("content-type").unwrap_or(""),
        )
        let media_ok = match kind {
          JsonBody => is_json_media(essence)
          FormBody => essence == "application/x-www-form-urlencoded"
          MultipartBody => essence == "multipart/form-data"
          TextBody => essence == "text/plain"
          NoBody => false
        }
        if !media_ok {
          return Err(error_response(state, 415, "unsupported_media_type"))
        }
      }
      parse_declared_body(state, endpoint)
    }
  }
}

///|
fn parse_declared_body(
  state : DispatchState,
  endpoint : Endpoint,
) -> Result[@json.Json, @core.Response] {
  let request = state.request
  let schema = endpoint.input.body.unwrap_or(@validation.null_schema())
  match endpoint.input.body_kind {
    NoBody => Ok(@json.Json::null())
    JsonBody => {
      if request.body.length() == 0 {
        return Err(error_response(state, 400, "invalid_json"))
      }
      let text = @utf8.decode(request.body[:]) catch {
        _ => return Err(error_response(state, 400, "invalid_json"))
      }
      Ok(@json.parse(text)) catch {
        _ => Err(error_response(state, 400, "invalid_json"))
      }
    }
    FormBody =>
      match parse_form_body(request.body, schema) {
        Some(value) => Ok(value)
        None => Err(error_response(state, 400, "invalid_form_data"))
      }
    MultipartBody => {
      let boundary = media_parameter(
        request.headers.get("content-type").unwrap_or(""),
        "boundary",
      )
      match boundary {
        Some(value) =>
          match parse_multipart_body(request.body, value, schema) {
            Some(parsed) => Ok(parsed)
            None => Err(error_response(state, 400, "invalid_form_data"))
          }
        None => Err(error_response(state, 400, "invalid_form_data"))
      }
    }
    TextBody =>
      Ok(@json.Json::string(@utf8.decode(request.body[:]))) catch {
        _ => Err(error_response(state, 400, "invalid_text"))
      }
  }
}

///|
fn prefixed_issues(
  location : String,
  issues : Array[@validation.Issue],
) -> Array[@validation.Issue] {
  issues.map(fn(issue) {
    let path : Array[@validation.PathSegment] = [
      @validation.PathSegment::Field(location),
    ]
    for segment in issue.path {
      path.push(segment)
    }
    { ..issue, path, }
  })
}

///|
fn validate_input(
  state : DispatchState,
  endpoint : Endpoint,
  route_match : @core.RouteMatch,
  body_value : @json.Json,
) -> Result[ValidatedInput, @core.Response] {
  let issues : Array[@validation.Issue] = []
  // Params: declared schema or raw strings from the route.
  let raw_params = @validation.json_object(
    route_match
    .params()
    .map(fn(param) {
      match param.1 {
        @core.ParamValue::Single(value) => (param.0, @json.Json::string(value))
        @core.ParamValue::Rest(values) =>
          (
            param.0,
            @json.Json::array(values.map(fn(v) { @json.Json::string(v) })),
          )
      }
    }),
  )
  let params = validate_position(
    endpoint.input.params,
    raw_params,
    "params",
    issues,
  )
  let raw_query = match endpoint.input.query {
    Some(schema) => @core.parse_query(state.request.query, Some(schema))
    None => @validation.json_object([])
  }
  let query = validate_position(
    endpoint.input.query,
    raw_query,
    "query",
    issues,
  )
  let raw_headers = match endpoint.input.headers {
    Some(schema) => {
      let pairs : Array[(String, @json.Json)] = []
      for (name, _) in object_fields(schema).unwrap_or([]) {
        match state.request.headers.get(name.to_lower()) {
          Some(value) => pairs.push((name, @json.Json::string(value)))
          None => ()
        }
      }
      @validation.json_object(pairs)
    }
    None => @validation.json_object([])
  }
  let headers = validate_position(
    endpoint.input.headers,
    raw_headers,
    "headers",
    issues,
  )
  let body = validate_position(endpoint.input.body, body_value, "body", issues)
  if !issues.is_empty() {
    let capped = if issues.length() > 100 {
      issues[0:100].to_owned()
    } else {
      issues
    }
    let response = @core.Response::json(
      400,
      @validation.json_object([
        ("error", @json.Json::string("validation_failed")),
        ("issues", @json.Json::array(capped.map(fn(issue) { issue.to_json() }))),
      ]),
    )
    return Err(finalize(state, response))
  }
  Ok({ params, query, headers, body, })
}

///|
fn validate_position(
  schema : @validation.Schema?,
  value : @json.Json,
  location : String,
  issues : Array[@validation.Issue],
) -> @json.Json {
  match schema {
    None => value
    Some(declared) =>
      match declared.validate(value) {
        Ok(validated) => validated
        Err(found) => {
          for issue in prefixed_issues(location, found) {
            issues.push(issue)
          }
          value
        }
      }
  }
}
