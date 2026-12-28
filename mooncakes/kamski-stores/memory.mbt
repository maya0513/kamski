///|
/// The memory store: one process-scoped state implementing every
/// store contract, so multi-step operations that span contracts
/// (password reset issue enqueueing mail, change invalidating reset
/// tokens) are atomic within the process. Its atomicity declaration
/// is honestly single-process (SPEC S-12); a transport that needs
/// transactional atomicity rejects it instead of weakening the
/// guarantee. Session and page-cache entries are stored as JSON
/// documents, as a persistent store would keep them, so unreadable
/// data surfaces through the same corrupt path.
pub struct ResetToken {
  token_hash : String
  user_id : String
  created_at_ms : Int64
  expires_at_ms : Int64
}

///|
pub struct MemoryState {
  sessions : Array[(String, @json.Json)]
  rate_events : Array[(String, Array[Int64])]
  idempotency : Array[IdempotencyRecord]
  job_dedupe : Array[JobDedupeRecord]
  auth_state : Array[(String, (@json.Json, Int64))]
  mail : Array[MailEntry]
  reset_tokens : Array[ResetToken]
  credentials : Array[CredentialRecord]
  objects : Array[ObjectRecord]
  page_cache : Array[(String, @json.Json)]
  tag_generations : Array[(String, Int64)]
  mut tag_epoch : Int64
}

///|
pub struct MemoryStore {
  state : Ref[MemoryState]
  max_entries : Int32
  max_object_bytes : Int64
  max_tracked_tags : Int32
}

///|
pub fn MemoryStore::new(
  max_entries~ : Int32 = 10000,
  max_object_bytes~ : Int64 = 16777216L,
  max_tracked_tags~ : Int32 = 1024,
) -> Result[MemoryStore, @validation.DeclarationError] {
  if max_entries <= 0 {
    return Err(
      decl_error(
        "invalid_capacity",
        "memory store",
        "max_entries must be positive, got \{max_entries}",
        "declare max_entries of at least 1",
      ),
    )
  }
  if max_object_bytes <= 0L {
    return Err(
      decl_error(
        "invalid_capacity",
        "memory store",
        "max_object_bytes must be positive, got \{max_object_bytes}",
        "declare max_object_bytes of at least 1",
      ),
    )
  }
  if max_tracked_tags <= 0 {
    return Err(
      decl_error(
        "invalid_capacity",
        "memory store",
        "max_tracked_tags must be positive, got \{max_tracked_tags}",
        "declare max_tracked_tags of at least 1",
      ),
    )
  }
  Ok({
    state: {
      val: {
        sessions: [],
        rate_events: [],
        idempotency: [],
        job_dedupe: [],
        auth_state: [],
        mail: [],
        reset_tokens: [],
        credentials: [],
        objects: [],
        page_cache: [],
        tag_generations: [],
        tag_epoch: 0L,
      },
    },
    max_entries,
    max_object_bytes,
    max_tracked_tags,
  })
}

///|
fn[T] find_index(items : Array[T], matches : (T) -> Bool) -> Int32? {
  for i, item in items {
    if matches(item) {
      return Some(i)
    }
  }
  None
}

///|
fn[T] evict_oldest(items : Array[T], capacity : Int32) -> Unit {
  while items.length() > capacity {
    ignore(items.remove(0))
  }
}

///|
fn json_int64(value : @json.Json?) -> Int64? {
  match value {
    Some(@json.Json::Number(n, ..)) if n == n.trunc() => Some(n.to_int64())
    _ => None
  }
}

///|
fn session_to_json(record : SessionRecord) -> @json.Json {
  @validation.json_object([
    ("id", @json.Json::string(record.id)),
    ("data", @validation.clone_json(record.data)),
    ("createdAtMs", @json.Json::number(record.created_at_ms.to_double())),
    ("expiresAtMs", @json.Json::number(record.expires_at_ms.to_double())),
  ])
}

///|
fn session_from_json(
  id : String,
  raw : @json.Json,
) -> Result[SessionRecord, StoreError] {
  let data = @validation.json_field(raw, "data")
  let created = json_int64(@validation.json_field(raw, "createdAtMs"))
  let expires = json_int64(@validation.json_field(raw, "expiresAtMs"))
  match (data, created, expires) {
    (Some(data), Some(created_at_ms), Some(expires_at_ms)) =>
      Ok({
        id,
        data: @validation.clone_json(data),
        created_at_ms,
        expires_at_ms,
      })
    _ =>
      Err(
        Corrupt(
          "session \{id} is stored in an unreadable form; " +
          "repair or delete the session row",
        ),
      )
  }
}

///|
/// Test and migration seam: stores a raw session document as a
/// persistent adapter would load it. Reading it back goes through
/// the same parse as any stored session, so corrupt data is Corrupt,
/// never absence (SPEC S-11).
pub fn MemoryStore::restore_raw_session(
  self : MemoryStore,
  id : String,
  raw : @json.Json,
) -> Unit {
  let sessions = self.state.val.sessions
  match find_index(sessions, fn(entry) { entry.0 == id }) {
    Some(i) => sessions[i] = (id, @validation.clone_json(raw))
    None => {
      sessions.push((id, @validation.clone_json(raw)))
      evict_oldest(sessions, self.max_entries)
    }
  }
}

///|
pub impl SessionStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl SessionStore for MemoryStore with fn create(self, record) {
  if check_non_empty("id", record.id) is Some(e) {
    return Err(e)
  }
  if record.expires_at_ms <= record.created_at_ms {
    return Err(
      invalid(
        "expires_at_ms", "expires_at_ms must be after created_at_ms", "pass an expiry later than the creation time",
      ),
    )
  }
  let sessions = self.state.val.sessions
  if find_index(sessions, fn(entry) { entry.0 == record.id }) is Some(_) {
    return Err(
      invalid(
        "id",
        "a session with id \{record.id} already exists",
        "create each session id once, or delete it first",
      ),
    )
  }
  sessions.push((record.id, session_to_json(record)))
  evict_oldest(sessions, self.max_entries)
  Ok(())
}

///|
pub impl SessionStore for MemoryStore with fn read(self, id, now_ms) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let sessions = self.state.val.sessions
  match find_index(sessions, fn(entry) { entry.0 == id }) {
    None => Ok(None)
    Some(i) =>
      match session_from_json(id, sessions[i].1) {
        Err(e) => Err(e)
        Ok(record) =>
          if now_ms >= record.expires_at_ms {
            ignore(sessions.remove(i))
            Ok(None)
          } else {
            Ok(Some(record))
          }
      }
  }
}

///|
pub impl SessionStore for MemoryStore with fn update_if_present(
  self,
  id,
  data,
  expires_at_ms,
  now_ms,
) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let sessions = self.state.val.sessions
  match find_index(sessions, fn(entry) { entry.0 == id }) {
    None => Ok(false)
    Some(i) =>
      match session_from_json(id, sessions[i].1) {
        Err(e) => Err(e)
        Ok(record) =>
          if now_ms >= record.expires_at_ms {
            ignore(sessions.remove(i))
            Ok(false)
          } else {
            sessions[i] = (
              id,
              session_to_json({
                ..record,
                data: @validation.clone_json(data),
                expires_at_ms,
              }),
            )
            Ok(true)
          }
      }
  }
}

///|
pub impl SessionStore for MemoryStore with fn delete(self, id) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let sessions = self.state.val.sessions
  match find_index(sessions, fn(entry) { entry.0 == id }) {
    Some(i) => ignore(sessions.remove(i))
    None => ()
  }
  Ok(())
}
