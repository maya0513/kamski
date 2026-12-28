/// Rate limit and endpoint idempotency gates (B-17..B-22). Order:
/// idempotency key check and replay, then the rate limit gate
/// (every limit is evaluated; requests-type limits consume even
/// when another limit rejects), then the idempotency claim, so a
/// rate-limited request never holds a claim and a replay never
/// consumes a limit. Bucket and claim keys are hashed; session ids
/// and principals never reach the store in the clear (B-18).

///|
priv enum GateOutcome {
  GateSuccess
  GateDeclaredError
  GateFailure
}

///|
priv struct GateState {
  buckets : Array[(RateLimitDecl, String)]
  claim : (IdempotencyDecl, String, String)?
}

///|
fn principal_from_resolved(resolved : @core.Resolved[@json.Json]) -> String {
  match resolved.get_by_capability("session") {
    Some(session) =>
      match json_string(@validation.json_field(session, "principal")) {
        Some(principal) => principal
        None =>
          match json_string(@validation.json_field(session, "user_id")) {
            Some(user_id) => user_id
            None =>
              json_string(@validation.json_field(session, "id")).unwrap_or(
                "anonymous",
              )
          }
      }
    None => "anonymous"
  }
}

///|
fn session_id_from_resolved(resolved : @core.Resolved[@json.Json]) -> String? {
  match resolved.get_by_capability("session") {
    Some(session) => json_string(@validation.json_field(session, "id"))
    None => None
  }
}

///|
fn key_input(endpoint : Endpoint, input : ValidatedInput) -> @json.Json {
  let body = match input.body {
    @json.Json::Object(fields) if !endpoint.key_input_redact.is_empty() => {
      let kept : Map[String, @json.Json] = Map([])
      for key, value in fields {
        if !endpoint.key_input_redact.contains(key) {
          kept[key] = value
        }
      }
      @json.Json::object(kept)
    }
    other => other
  }
  @validation.json_object([
    ("params", input.params),
    ("query", input.query),
    ("headers", input.headers),
    ("body", body),
  ])
}

///|
fn bucket_material(
  state : DispatchState,
  endpoint : Endpoint,
  limit : RateLimitDecl,
  input : ValidatedInput,
  resolved : @core.Resolved[@json.Json],
) -> Result[String?, @core.Response] {
  // None means: reject for missing IP.
  match limit.key {
    PrincipalKey => Ok(Some("principal:" + principal_from_resolved(resolved)))
    SessionKey =>
      match session_id_from_resolved(resolved) {
        Some(id) => Ok(Some("session:" + id))
        None => {
          report_error(
            state, "rate_limit_key_failed", "session-keyed limit reached without a session",
            500,
          )
          Err(error_response(state, 500, "internal_error"))
        }
      }
    IpKey(missing) =>
      match state.client_ip {
        Some(ip) =>
          match normalize_ip(ip) {
            Some(normalized) => Ok(Some("ip:" + normalized))
            None =>
              match missing {
                RejectMissingIp => Ok(None)
                SharedBucket => Ok(Some("ip:shared"))
              }
          }
        None =>
          match missing {
            RejectMissingIp => Ok(None)
            SharedBucket => Ok(Some("ip:shared"))
          }
      }
    CustomKey(key_fn) => {
      let context : KeyContext = {
        request: state.request,
        input: key_input(endpoint, input),
        resolved,
        client_ip: state.client_ip,
        now_ms: state.ctx.now_ms,
      }
      let material = key_fn(context) catch {
        error => {
          report_error(state, "rate_limit_key_failed", "\{error}", 500)
          return Err(error_response(state, 500, "internal_error"))
        }
      }
      match material {
        Ok(value) => Ok(Some("custom:" + value))
        Err(message) => {
          report_error(state, "rate_limit_key_failed", message, 500)
          Err(error_response(state, 500, "internal_error"))
        }
      }
    }
  }
}

///|
fn idempotency_key_format_ok(key : String) -> Bool {
  key.length() >= 1 &&
  key.length() <= 512 &&
  key.all(fn(c) { c.to_int() >= 0x21 && c.to_int() <= 0x7e })
}

///|
fn replay_response(
  state : DispatchState,
  record : @stores.IdempotencyRecord,
) -> @core.Response {
  match record.response {
    Some(stored) => {
      let entries = stored.headers.entries()
      entries.push(("idempotency-replayed", "true"))
      match
        @core.Response::new(
          status=stored.status,
          headers=@core.Headers::new(entries),
          body=stored.body,
        ) {
        Ok(response) => finalize(state, response)
        Err(_) => error_response(state, 500, "internal_error")
      }
    }
    None => error_response(state, 409, "idempotency_in_progress")
  }
}

///|
fn existing_verdict(
  state : DispatchState,
  record : @stores.IdempotencyRecord,
  fingerprint : String,
) -> @core.Response {
  if record.fingerprint != fingerprint {
    error_response(state, 422, "idempotency_key_reused")
  } else if record.completed {
    replay_response(state, record)
  } else {
    error_response(state, 409, "idempotency_in_progress")
  }
}

///|
async fn run_gates(
  state : DispatchState,
  endpoint : Endpoint,
  input : ValidatedInput,
  resolved : @core.Resolved[@json.Json],
) -> Result[GateState, @core.Response] {
  let label = endpoint.method.to_string() + " " + endpoint.pattern.source()
  let presented = state.request.headers.get_all("idempotency-key")
  let mut claim_material : (IdempotencyDecl, String, String)? = None
  match endpoint.idempotency {
    None =>
      if !presented.is_empty() {
        let declared_header = match endpoint.input.headers {
          Some(schema) =>
            object_fields(schema)
            .unwrap_or([])
            .any(fn(field) { field.0.to_lower() == "idempotency-key" })
          None => false
        }
        if !declared_header {
          return Err(error_response(state, 400, "idempotency_key_not_declared"))
        }
      }
    Some(declared) => {
      let key = match presented {
        [] => return Err(error_response(state, 400, "idempotency_key_required"))
        [value] if idempotency_key_format_ok(value) => value
        _ => return Err(error_response(state, 400, "idempotency_key_invalid"))
      }
      let principal = (declared.principal)(resolved) catch {
        error => {
          report_error(state, "idempotency_principal_failed", "\{error}", 500)
          return Err(error_response(state, 500, "internal_error"))
        }
      }
      let principal = match principal {
        Ok(value) => value
        Err(message) => {
          report_error(state, "idempotency_principal_failed", message, 500)
          return Err(error_response(state, 500, "internal_error"))
        }
      }
      let fingerprint = sha256_hex(
        @utf8.encode(canonical_json(key_input(endpoint, input))),
      )
      let store_key = sha256_hex(
        @utf8.encode(label + "\n" + principal + "\n" + key),
      )
      match declared.store.get(store_key, state.ctx.now_ms) {
        Err(error) => {
          report_error(state, "store_failed", error.message(), 500)
          return Err(error_response(state, 500, "internal_error"))
        }
        Ok(Some(record)) =>
          return Err(existing_verdict(state, record, fingerprint))
        Ok(None) => ()
      }
      claim_material = Some((declared, store_key, fingerprint))
    }
  }
  // Rate limit gate: every limit is evaluated (B-19).
  let buckets : Array[(RateLimitDecl, String)] = []
  let mut retry_after_ms : Int64 = 0L
  let mut rejected = false
  for index, limit in endpoint.rate_limits {
    let material = match
      bucket_material(state, endpoint, limit, input, resolved) {
      Ok(material) => material
      Err(response) => return Err(response)
    }
    match material {
      None => {
        rejected = true
        let wait = limit.window_seconds * 1000L
        if wait > retry_after_ms {
          retry_after_ms = wait
        }
      }
      Some(material) => {
        let bucket = sha256_hex(@utf8.encode(label + "\n\{index}\n" + material))
        buckets.push((limit, bucket))
        let window_ms = limit.window_seconds * 1000L
        let decision = match limit.counting {
          CountRequests =>
            limit.store.consume(
              bucket,
              limit.limit,
              window_ms,
              state.ctx.now_ms,
            )
          CountFailures =>
            limit.store.peek(bucket, limit.limit, window_ms, state.ctx.now_ms)
        }
        match decision {
          Err(error) => {
            report_error(state, "store_failed", error.message(), 500)
            return Err(error_response(state, 500, "internal_error"))
          }
          Ok(decision) =>
            if !decision.allowed {
              rejected = true
              if decision.retry_after_ms > retry_after_ms {
                retry_after_ms = decision.retry_after_ms
              }
            }
        }
      }
    }
  }
  if rejected {
    let seconds = (retry_after_ms + 999L) / 1000L
    let response = @core.Response::error_json(429, "rate_limited")
    let entries = response.headers.entries()
    entries.push(("retry-after", "\{if seconds < 1L { 1L } else { seconds }}"))
    let stamped = match
      @core.Response::new(
        status=429,
        headers=@core.Headers::new(entries),
        body=response.body,
      ) {
      Ok(value) => finalize(state, value)
      Err(_) => finalize(state, response)
    }
    return Err(stamped)
  }
  // Idempotency claim, after the gate (B-46).
  let mut claim : (IdempotencyDecl, String, String)? = None
  match claim_material {
    Some((declared, store_key, fingerprint)) => {
      let claim_id = random_hex(16)
      match
        declared.store.claim(
          store_key,
          claim_id,
          fingerprint,
          declared.pending_ms,
          state.ctx.now_ms,
        ) {
        Err(error) => {
          report_error(state, "store_failed", error.message(), 500)
          return Err(error_response(state, 500, "internal_error"))
        }
        Ok(@stores.ClaimOutcome::Won) =>
          claim = Some((declared, store_key, claim_id))
        Ok(@stores.ClaimOutcome::Existing(record)) =>
          return Err(existing_verdict(state, record, fingerprint))
      }
    }
    None => ()
  }
  Ok({ buckets, claim, })
}
