/// Store contracts (SPEC S-01, S-11, S-12). Every store declares its
/// own scope; the application does not choose it. Absence and failure
/// are different results: absence is an ordinary empty value, failure
/// is a StoreError, and a failure must never be dressed up as absence
/// (or as a 401). All store operations are async; the memory
/// implementation completes immediately. Time-sensitive operations
/// take `now_ms` explicitly so tests fix the clock without sleeping
/// (X-04).

///|
/// How widely a store's state is shared, declared by the store
/// itself (SPEC S-01).
#derive(Eq, Debug)
pub(all) enum Scope {
  Process
  Host
  Shared
}

///|
pub fn Scope::to_string(self : Scope) -> String {
  match self {
    Process => "process"
    Host => "host"
    Shared => "shared"
  }
}

///|
pub fn Scope::parse(
  text : String,
) -> Result[Scope, @validation.DeclarationError] {
  match text {
    "process" => Ok(Process)
    "host" => Ok(Host)
    "shared" => Ok(Shared)
    _ =>
      Err(
        decl_error(
          "unknown_scope",
          "store scope",
          "\{text} is not a store scope",
          "declare scope as process, host, or shared",
        ),
      )
  }
}

///|
fn scope_rank(scope : Scope) -> Int32 {
  match scope {
    Process => 0
    Host => 1
    Shared => 2
  }
}

///|
/// Rejects a custom store that declares no scope (SPEC S-01, SV-01).
pub fn require_scope(
  scope : Scope?,
  location : String,
) -> Result[Scope, @validation.DeclarationError] {
  match scope {
    Some(declared) => Ok(declared)
    None =>
      Err(
        decl_error(
          "missing_scope", location, "the store declares no scope", "declare scope as process, host, or shared on the store itself",
        ),
      )
  }
}

///|
/// Rejects a store whose scope is narrower than the transport needs,
/// naming the store (SPEC B-50 in the backend batch).
pub fn require_scope_at_least(
  actual : Scope,
  minimum : Scope,
  location : String,
) -> Result[Unit, @validation.DeclarationError] {
  if scope_rank(actual) >= scope_rank(minimum) {
    Ok(())
  } else {
    Err(
      decl_error(
        "scope_too_narrow",
        location,
        "store scope is \{actual.to_string()} but this transport needs " +
        "at least \{minimum.to_string()}",
        "use a store whose declared scope covers the transport",
      ),
    )
  }
}

///|
/// Atomicity a multi-step contract declares (SPEC S-12).
/// Transactional means atomic across processes; single-process means
/// atomic only inside one process, which is what the memory store
/// honestly declares.
#derive(Eq, Debug)
pub(all) enum Atomicity {
  Transactional
  SingleProcess
}

///|
pub fn Atomicity::to_string(self : Atomicity) -> String {
  match self {
    Transactional => "transactional"
    SingleProcess => "single-process"
  }
}

///|
/// Rejects a store that cannot meet the required atomicity instead
/// of silently weakening the guarantee (SPEC S-12, SV-16).
pub fn require_atomicity(
  actual : Atomicity,
  required : Atomicity,
  location : String,
) -> Result[Unit, @validation.DeclarationError] {
  match (actual, required) {
    (SingleProcess, Transactional) =>
      Err(
        decl_error(
          "atomicity_not_satisfied", location, "store atomicity is single-process but transactional is required",
          "use a store that declares transactional atomicity",
        ),
      )
    _ => Ok(())
  }
}

///|
/// A caller contract violation, naming the argument, the cause, and
/// the fix (SPEC S-11).
#derive(Eq, Debug)
pub(all) struct InvalidArgument {
  argument : String
  cause : String
  fix : String
}

///|
/// The store error contract (SPEC S-11). Callers fail closed on any
/// of these; none of them is absence.
#derive(Debug)
pub(all) enum StoreError {
  Unavailable(String)
  Corrupt(String)
  InvalidArgument(InvalidArgument)
}

///|
pub fn StoreError::kind_name(self : StoreError) -> String {
  match self {
    Unavailable(_) => "unavailable"
    Corrupt(_) => "corrupt"
    InvalidArgument(_) => "invalid_argument"
  }
}

///|
pub fn StoreError::message(self : StoreError) -> String {
  match self {
    Unavailable(detail) => "store unavailable: \{detail}"
    Corrupt(detail) => "store data corrupt: \{detail}"
    InvalidArgument(invalid) =>
      "invalid argument \{invalid.argument}: \{invalid.cause}; " +
      "fix: \{invalid.fix}"
  }
}

///|
fn invalid(argument : String, cause : String, fix : String) -> StoreError {
  InvalidArgument({ argument, cause, fix, })
}

///|
fn check_non_empty(argument : String, value : String) -> StoreError? {
  if value.is_empty() {
    Some(
      invalid(
        argument,
        "\{argument} must not be empty",
        "pass a non-empty \{argument}",
      ),
    )
  } else {
    None
  }
}

///|
fn check_positive_ms(argument : String, value : Int64) -> StoreError? {
  if value <= 0L {
    Some(
      invalid(
        argument,
        "\{argument} must be positive, got \{value}",
        "pass a positive \{argument} in milliseconds",
      ),
    )
  } else {
    None
  }
}

///|
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  @validation.DeclarationError::new(kind~, location~, cause~, fix~)
}

///|
/// A store whose scope is declared before the real store is bound
/// (SPEC S-01). Binding a store with a different scope is a
/// declaration error naming both scopes; using it before binding
/// fails closed instead of behaving like an empty store.
pub struct Deferred[T] {
  declared_scope : Scope
  bound : Ref[T?]
  scope_of : (T) -> Scope
}

///|
pub fn[T] Deferred::new(
  declared_scope : Scope,
  scope_of : (T) -> Scope,
) -> Deferred[T] {
  { declared_scope, bound: { val: None, }, scope_of, }
}

///|
pub fn[T] Deferred::scope(self : Deferred[T]) -> Scope {
  self.declared_scope
}

///|
pub fn[T] Deferred::bind(
  self : Deferred[T],
  store : T,
) -> Result[Unit, @validation.DeclarationError] {
  let actual = (self.scope_of)(store)
  if actual != self.declared_scope {
    return Err(
      decl_error(
        "scope_mismatch",
        "deferred store",
        "declared scope is \{self.declared_scope.to_string()} but the " +
        "bound store declares \{actual.to_string()}",
        "bind a store whose scope matches the declaration",
      ),
    )
  }
  if self.bound.val is Some(_) {
    return Err(
      decl_error(
        "already_bound", "deferred store", "the deferred store is already bound",
        "bind each deferred store exactly once",
      ),
    )
  }
  self.bound.val = Some(store)
  Ok(())
}

///|
pub fn[T] Deferred::get(self : Deferred[T]) -> Result[T, StoreError] {
  match self.bound.val {
    Some(store) => Ok(store)
    None =>
      Err(
        Unavailable(
          "deferred store used before binding; declared scope is " +
          self.declared_scope.to_string(),
        ),
      )
  }
}

///|
/// Clock seam (SPEC X-04). Epoch milliseconds everywhere.
pub(open) trait Clock {
  fn now_ms(Self) -> Int64
}

///|
pub struct SystemClock {}

///|
pub fn SystemClock::new() -> SystemClock {
  SystemClock::{ }
}

///|
extern "js" fn js_date_now() -> Double =
  #| () => Date.now()

///|
pub impl Clock for SystemClock with fn now_ms(_self) {
  js_date_now().to_int64()
}

///|
/// A manually driven clock for tests and simulations.
pub struct ManualClock {
  current : Ref[Int64]
}

///|
pub fn ManualClock::new(initial_ms : Int64) -> ManualClock {
  { current: { val: initial_ms, }, }
}

///|
pub fn ManualClock::set(self : ManualClock, now_ms : Int64) -> Unit {
  self.current.val = now_ms
}

///|
pub fn ManualClock::advance(self : ManualClock, delta_ms : Int64) -> Unit {
  self.current.val += delta_ms
}

///|
pub impl Clock for ManualClock with fn now_ms(self) {
  self.current.val
}

///|
/// Randomness seam (SPEC X-04). The default is the platform CSPRNG.
pub(open) trait RandomSource {
  fn bytes(Self, Int32) -> Bytes
}

///|
pub struct SystemRandom {}

///|
pub fn SystemRandom::new() -> SystemRandom {
  SystemRandom::{ }
}

///|
extern "js" fn js_random_bytes(count : Int32) -> FixedArray[Int32] =
  #| (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a); }

///|
pub impl RandomSource for SystemRandom with fn bytes(_self, count) {
  let raw = js_random_bytes(count)
  let bytes : Array[Byte] = []
  for i in 0..<raw.length() {
    bytes.push(raw[i].to_byte())
  }
  Bytes::from_array(bytes[:])
}
