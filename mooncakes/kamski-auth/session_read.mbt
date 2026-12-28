/// The session read pipeline (A-03): signature, absolute cap,
/// expiry, epoch, version, sliding renewal. Every stage fails
/// closed; a store failure is an error, tampering is absence, and
/// renewal never resurrects a session deleted underneath.

///|
pub async fn SessionManager::read(
  self : SessionManager,
  request : @core.Request,
  now_ms : Int64,
) -> Result[SessionRead, @stores.StoreError] {
  let values = @backend.cookie_values(request.headers, self.options.cookie_name)
  match values {
    [value] => self.read_cookie_value(value, now_ms, Some(request))
    _ => Ok({ session: None, set_cookies: [], })
  }
}

///|
pub async fn SessionManager::read_cookie_value(
  self : SessionManager,
  value : String,
  now_ms : Int64,
  request : @core.Request?,
) -> Result[SessionRead, @stores.StoreError] {
  let absent : SessionRead = { session: None, set_cookies: [], }
  let dot = value.find(".")
  let (id, signature) = match dot {
    Some(at) => (value[0:at].to_owned(), value[at + 1:].to_owned())
    None => return Ok(absent)
  }
  if !@backend.is_uuid(id) {
    return Ok(absent)
  }
  let presented = match @backend.base64url_decode(signature) {
    Some(bytes) if bytes.length() == 32 => bytes
    _ => return Ok(absent)
  }
  let mut verified = false
  let mut previous_secret = false
  let current = @backend.hmac_sha256(self.options.secret, @utf8.encode(id))
  if @backend.constant_time_equal(current, presented) {
    verified = true
  } else {
    for secret in self.options.previous_secrets {
      let candidate = @backend.hmac_sha256(secret, @utf8.encode(id))
      if @backend.constant_time_equal(candidate, presented) {
        verified = true
        previous_secret = true
      }
    }
  }
  if !verified {
    return Ok(absent)
  }
  let store = match self.bound_store() {
    Ok(store) => store
    Err(error) => return Err(error)
  }
  let record = match store.read(id, now_ms) {
    Err(error) => return Err(error)
    Ok(None) => return Ok(absent)
    Ok(Some(record)) => record
  }
  let data = match @validation.json_field(record.data, "data") {
    Some(data) => data
    None =>
      return Err(
        @stores.StoreError::Corrupt(
          "session record \{id} has no data field; fix the session table row",
        ),
      )
  }
  let created_at_ms = json_number(
      @validation.json_field(record.data, "created_at_ms"),
    )
    .map(fn(n) { n.to_int64() })
    .unwrap_or(record.created_at_ms)
  let cap_expires = json_number(
    @validation.json_field(record.data, "cap_expires_at_ms"),
  ).map(fn(n) { n.to_int64() })
  // Absolute cap: renewal is clipped by it and reaching it ends
  // the session even if the record expiry is later.
  match cap_expires {
    Some(cap) if now_ms >= cap => {
      ignore(store.delete(id))
      return Ok(absent)
    }
    _ => ()
  }
  let mut session_data = data
  let mut expires_at_ms = record.expires_at_ms
  // Epoch check: a password change or reset elsewhere ends this
  // session (A-16).
  match self.options.epoch_check {
    Some(check) => {
      let current_epoch = check(session_data) catch { error => Err("\{error}") }
      match current_epoch {
        Ok(true) => ()
        Ok(false) => {
          ignore(store.delete(id))
          return Ok(absent)
        }
        Err(message) => return Err(@stores.StoreError::Unavailable(message))
      }
    }
    None => ()
  }
  // Version check on every read path (A-04).
  match self.options.version {
    Some(version) => {
      if request is None {
        return Err(
          @stores.StoreError::Unavailable(
            "versioned session read requires the request context",
          ),
        )
      }
      let context : VersionContext = { request, now_ms, }
      let carried = (version.of)(session_data)
      let expected = (version.current)(session_data, context) catch {
        error => return Err(@stores.StoreError::Unavailable("\{error}"))
      }
      if @backend.canonical_json(carried) != @backend.canonical_json(expected) {
        match version.refresh {
          None => {
            ignore(store.delete(id))
            return Ok(absent)
          }
          Some(refresh) => {
            let refreshed = refresh(session_data, context) catch {
              error => return Err(@stores.StoreError::Unavailable("\{error}"))
            }
            match refreshed {
              None => {
                ignore(store.delete(id))
                return Ok(absent)
              }
              Some(new_data) =>
                // Remaining ttl is preserved across the refresh.
                match
                  store.update_if_present(
                    id,
                    wrapper_json(new_data, created_at_ms, cap_expires),
                    expires_at_ms,
                    now_ms,
                  ) {
                  Err(error) => return Err(error)
                  Ok(false) => return Ok(absent)
                  Ok(true) => session_data = new_data
                }
            }
          }
        }
      }
    }
    None => ()
  }
  // Sliding renewal, clipped by the absolute cap (A-03).
  let mut set_cookies : Array[String] = []
  if self.options.sliding {
    match self.options.ttl_ms {
      Some(ttl) =>
        if expires_at_ms - now_ms < ttl / 2L {
          let mut renewed = now_ms + ttl
          match cap_expires {
            Some(cap) if cap < renewed => renewed = cap
            _ => ()
          }
          if renewed > expires_at_ms {
            match
              store.update_if_present(
                id,
                wrapper_json(session_data, created_at_ms, cap_expires),
                renewed,
                now_ms,
              ) {
              Err(error) => return Err(error)
              Ok(false) => return Ok(absent)
              Ok(true) => {
                expires_at_ms = renewed
                set_cookies = self.cookie_pair(id)
              }
            }
          }
        }
      None => ()
    }
  }
  if previous_secret && set_cookies.is_empty() {
    // Verified under a previous secret; reissue under the current
    // one so rotation completes (A-03).
    set_cookies = self.cookie_pair(id)
  }
  Ok({
    session: Some({
      id,
      data: @validation.clone_json(session_data),
      created_at_ms,
      expires_at_ms,
      csrf_token: self.csrf_token_for(id),
    }),
    set_cookies,
  })
}
