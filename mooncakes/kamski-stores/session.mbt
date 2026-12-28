///|
/// Session store contract (SPEC S-11, S-12). Each operation is one
/// atomic step; in particular update-if-present never resurrects a
/// deleted or expired record. A corrupt stored record is a Corrupt
/// error, not absence.
#derive(Eq, Debug)
pub(all) struct SessionRecord {
  id : String
  data : @json.Json
  created_at_ms : Int64
  expires_at_ms : Int64
}

///|
pub fn SessionRecord::clone(self : SessionRecord) -> SessionRecord {
  { ..self, data: @validation.clone_json(self.data), }
}

///|
pub(open) trait SessionStore {
  fn scope(Self) -> Scope
  async fn create(Self, SessionRecord) -> Result[Unit, StoreError]
  async fn read(Self, String, Int64) -> Result[SessionRecord?, StoreError]
  async fn update_if_present(Self, String, @json.Json, Int64, Int64) -> Result[
    Bool,
    StoreError,
  ]
  async fn delete(Self, String) -> Result[Unit, StoreError]
}

///|
/// Rate limit store contract (SPEC S-03): a sliding-window log.
/// Events count while younger than the window, so capacity returns
/// continuously with no fixed-window cliff. Consume is an atomic
/// check-and-record; peek and record are separate for failures-type
/// limits that record only after a declared error (B-17).
#derive(Eq, Debug)
pub(all) struct RateLimitDecision {
  allowed : Bool
  remaining : Int32
  retry_after_ms : Int64
}

///|
pub(open) trait RateLimitStore {
  fn scope(Self) -> Scope
  async fn consume(Self, String, Int32, Int64, Int64) -> Result[
    RateLimitDecision,
    StoreError,
  ]
  async fn peek(Self, String, Int32, Int64, Int64) -> Result[
    RateLimitDecision,
    StoreError,
  ]
  async fn record(Self, String, Int64, Int64) -> Result[Unit, StoreError]
  async fn reset(Self, String) -> Result[Unit, StoreError]
}

///|
/// Auth state store contract (SPEC S-06): one-time, expiring values
/// such as OAuth state/PKCE and passkey challenges. Take is atomic;
/// exactly one caller ever receives the value.
pub(open) trait AuthStateStore {
  fn scope(Self) -> Scope
  async fn put(Self, String, @json.Json, Int64, Int64) -> Result[
    Unit,
    StoreError,
  ]
  async fn take(Self, String, Int64) -> Result[@json.Json?, StoreError]
  async fn delete(Self, String) -> Result[Unit, StoreError]
}
