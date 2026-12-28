/// Session creation, update, destruction, and rotation (A-02, A-03).

///|
fn uuid_from_bytes(raw : Bytes) -> String {
  let bytes : Array[Byte] = []
  for i in 0..<16 {
    bytes.push(if i < raw.length() { raw[i] } else { (0).to_byte() })
  }
  bytes[6] = ((bytes[6].to_int() & 0x0f) | 0x40).to_byte()
  bytes[8] = ((bytes[8].to_int() & 0x3f) | 0x80).to_byte()
  let hex = @hex.encode(Bytes::from_array(bytes[:])[:])
  hex[0:8].to_owned() +
  "-" +
  hex[8:12].to_owned() +
  "-" +
  hex[12:16].to_owned() +
  "-" +
  hex[16:20].to_owned() +
  "-" +
  hex[20:32].to_owned()
}

///|
fn wrapper_json(
  data : @json.Json,
  created_at_ms : Int64,
  cap_expires_at_ms : Int64?,
) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = [
    ("data", @validation.clone_json(data)),
    ("created_at_ms", @json.Json::number(created_at_ms.to_double())),
  ]
  match cap_expires_at_ms {
    Some(cap) =>
      pairs.push(("cap_expires_at_ms", @json.Json::number(cap.to_double())))
    None => ()
  }
  obj(pairs)
}

///|
/// Creates a session and issues its cookies. The cookies exist only
/// after the store write succeeds (A-02).
pub async fn SessionManager::create(
  self : SessionManager,
  data : @json.Json,
  now_ms : Int64,
) -> Result[SessionGrant, @stores.StoreError] {
  let store = match self.bound_store() {
    Ok(store) => store
    Err(error) => return Err(error)
  }
  let id = uuid_from_bytes((self.options.random)(16))
  let cap_expires = self.options.absolute_cap_ms.map(fn(cap) { now_ms + cap })
  let ttl_expires = match self.options.ttl_ms {
    Some(ttl) => now_ms + ttl
    None =>
      match cap_expires {
        Some(cap) => cap
        // No ttl and no cap declared: the record still expires,
        // thirty days out, and the cookie carries no Max-Age.
        None => now_ms + 2592000000L
      }
  }
  let expires = match cap_expires {
    Some(cap) if cap < ttl_expires => cap
    _ => ttl_expires
  }
  let record : @stores.SessionRecord = {
    id,
    data: wrapper_json(data, now_ms, cap_expires),
    created_at_ms: now_ms,
    expires_at_ms: expires,
  }
  match store.create(record) {
    Err(error) => Err(error)
    Ok(_) =>
      Ok({
        session: {
          id,
          data: @validation.clone_json(data),
          created_at_ms: now_ms,
          expires_at_ms: expires,
          csrf_token: self.csrf_token_for(id),
        },
        set_cookies: self.cookie_pair(id),
      })
  }
}

///|
/// Replaces session data, preserving expiry and cap. False means
/// the session is gone; it is not resurrected (S-12).
pub async fn SessionManager::update(
  self : SessionManager,
  id : String,
  data : @json.Json,
  now_ms : Int64,
) -> Result[Bool, @stores.StoreError] {
  let store = match self.bound_store() {
    Ok(store) => store
    Err(error) => return Err(error)
  }
  let record = match store.read(id, now_ms) {
    Err(error) => return Err(error)
    Ok(None) => return Ok(false)
    Ok(Some(record)) => record
  }
  let created_at_ms = json_number(
      @validation.json_field(record.data, "created_at_ms"),
    )
    .map(fn(n) { n.to_int64() })
    .unwrap_or(record.created_at_ms)
  let cap_expires = json_number(
    @validation.json_field(record.data, "cap_expires_at_ms"),
  ).map(fn(n) { n.to_int64() })
  store.update_if_present(
    id,
    wrapper_json(data, created_at_ms, cap_expires),
    record.expires_at_ms,
    now_ms,
  )
}

///|
/// Destroys a session by id and returns the clearing cookies. A
/// store failure returns the error and no cookies: the client is
/// not told the session ended while it may still exist (A-02).
pub async fn SessionManager::destroy_by_id(
  self : SessionManager,
  id : String,
) -> Result[Array[String], @stores.StoreError] {
  let store = match self.bound_store() {
    Ok(store) => store
    Err(error) => return Err(error)
  }
  match store.delete(id) {
    Err(error) => Err(error)
    Ok(_) => Ok(self.clearing_cookies())
  }
}

///|
/// Destroys the session a request presents, when its signature
/// verifies. An unverifiable cookie destroys nothing and still
/// clears, so logout is idempotent (AV-05).
pub async fn SessionManager::destroy(
  self : SessionManager,
  request : @core.Request,
  now_ms : Int64,
) -> Result[Array[String], @stores.StoreError] {
  match self.read(request, now_ms) {
    Err(error) => Err(error)
    Ok(read) =>
      match read.session {
        Some(session) => self.destroy_by_id(session.id)
        None => Ok(self.clearing_cookies())
      }
  }
}

///|
/// Rotates the session id, keeping data and the absolute cap's
/// origin (A-03). The old id is destroyed; if that fails the new
/// session is rolled back and the error surfaces.
pub async fn SessionManager::rotate(
  self : SessionManager,
  request : @core.Request,
  now_ms : Int64,
) -> Result[SessionGrant?, @stores.StoreError] {
  let read = match self.read(request, now_ms) {
    Err(error) => return Err(error)
    Ok(read) => read
  }
  let session = match read.session {
    Some(session) => session
    None => return Ok(None)
  }
  let store = match self.bound_store() {
    Ok(store) => store
    Err(error) => return Err(error)
  }
  let record = match store.read(session.id, now_ms) {
    Err(error) => return Err(error)
    Ok(None) => return Ok(None)
    Ok(Some(record)) => record
  }
  let cap_expires = json_number(
    @validation.json_field(record.data, "cap_expires_at_ms"),
  ).map(fn(n) { n.to_int64() })
  let new_id = uuid_from_bytes((self.options.random)(16))
  let expires = match self.options.ttl_ms {
    Some(ttl) => {
      let candidate = now_ms + ttl
      match cap_expires {
        Some(cap) if cap < candidate => cap
        _ => candidate
      }
    }
    None => record.expires_at_ms
  }
  let new_record : @stores.SessionRecord = {
    id: new_id,
    data: wrapper_json(session.data, session.created_at_ms, cap_expires),
    created_at_ms: session.created_at_ms,
    expires_at_ms: expires,
  }
  match store.create(new_record) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match store.delete(session.id) {
    Err(error) => {
      ignore(store.delete(new_id))
      Err(error)
    }
    Ok(_) =>
      Ok(
        Some({
          session: {
            id: new_id,
            data: session.data,
            created_at_ms: session.created_at_ms,
            expires_at_ms: expires,
            csrf_token: self.csrf_token_for(new_id),
          },
          set_cookies: self.cookie_pair(new_id),
        }),
      )
  }
}
