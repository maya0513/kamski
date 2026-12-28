/// Signed session cookies over a SessionStore (A-01..A-04, A-07).
/// The cookie value is `<session-id>.<signature>` with an
/// HMAC-SHA256 signature through WebCrypto; the CSRF token is
/// derived from the session id under the same secret. Reading is
/// fail-closed at every stage, and store failure is an error, never
/// absence.

///|
pub(all) struct VersionContext {
  request : @core.Request?
  now_ms : Int64
}

///|
/// Session data versioning (A-04): `of` reads the version carried by
/// the data, `current` computes the version the data should carry
/// now, and `refresh` optionally rewrites stale data. Without a
/// refresh, stale data is revoked lazily on read.
pub(all) struct VersionDecl {
  of : (@json.Json) -> @json.Json
  current : async (@json.Json, VersionContext) -> @json.Json
  refresh : (async (@json.Json, VersionContext) -> @json.Json?)?
}

///|
pub(all) struct SessionOptions {
  secret : Bytes
  previous_secrets : Array[Bytes]
  cookie_name : String
  csrf_cookie_name : String
  path : String
  same_site : @backend.SameSite
  secure : Bool
  ttl_ms : Int64?
  absolute_cap_ms : Int64?
  sliding : Bool
  version : VersionDecl?
  epoch_check : (async (@json.Json) -> Result[Bool, String])?
  random : (Int32) -> Bytes
}

///|
pub fn session_options(
  secret~ : Bytes,
  previous_secrets~ : Array[Bytes] = [],
  cookie_name~ : String = "kamski_session",
  csrf_cookie_name~ : String = "kamski_csrf",
  path~ : String = "/",
  same_site~ : @backend.SameSite = @backend.SameSite::Lax,
  secure~ : Bool = true,
  ttl_ms~ : Int64? = None,
  absolute_cap_ms~ : Int64? = None,
  sliding~ : Bool = false,
  version~ : VersionDecl? = None,
  epoch_check~ : (async (@json.Json) -> Result[Bool, String])? = None,
  random~ : (Int32) -> Bytes = @backend.random_bytes,
) -> SessionOptions {
  {
    secret,
    previous_secrets: previous_secrets.copy(),
    cookie_name,
    csrf_cookie_name,
    path,
    same_site,
    secure,
    ttl_ms,
    absolute_cap_ms,
    sliding,
    version,
    epoch_check,
    random,
  }
}

///|
pub(all) struct SessionInfo {
  id : String
  data : @json.Json
  created_at_ms : Int64
  expires_at_ms : Int64
  csrf_token : String
}

///|
pub(all) struct SessionGrant {
  session : SessionInfo
  set_cookies : Array[String]
}

///|
pub(all) struct SessionRead {
  session : SessionInfo?
  set_cookies : Array[String]
}

///|
pub struct SessionManager {
  options : SessionOptions
  store : Ref[&@stores.SessionStore?]
  declared_scope : @stores.Scope?
  instance : @core.Instance
}

///|
fn check_session_options(
  options : SessionOptions,
) -> Result[Unit, @validation.DeclarationError] {
  let location = "session manager"
  if options.secret.length() < 32 {
    return Err(
      decl_error(
        "weak_secret",
        location,
        "the session secret is \{options.secret.length()} bytes",
        "declare a secret of at least 32 bytes",
      ),
    )
  }
  for previous in options.previous_secrets {
    if previous.length() < 32 {
      return Err(
        decl_error(
          "weak_secret",
          location,
          "a previous session secret is \{previous.length()} bytes",
          "declare previous secrets of at least 32 bytes",
        ),
      )
    }
    if @backend.constant_time_equal(previous, options.secret) {
      return Err(
        decl_error(
          "weak_secret", location, "a previous secret equals the current secret, so rotation would change nothing",
          "remove the duplicate previous secret",
        ),
      )
    }
  }
  if options.cookie_name == options.csrf_cookie_name {
    return Err(
      decl_error(
        "invalid_cookie_name",
        location,
        "session and CSRF cookies share the name \{options.cookie_name}",
        "declare distinct session and CSRF cookie names",
      ),
    )
  }
  let attrs = session_cookie_attrs(options, true)
  match @backend.check_cookie_name(options.cookie_name, attrs, location) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let csrf_attrs = session_cookie_attrs(options, false)
  match
    @backend.check_cookie_name(options.csrf_cookie_name, csrf_attrs, location) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match options.ttl_ms {
    Some(ttl) if ttl <= 0L =>
      return Err(
        decl_error(
          "invalid_session_ttl",
          location,
          "session ttl \{ttl} ms is not positive",
          "declare a positive session ttl",
        ),
      )
    _ => ()
  }
  match options.absolute_cap_ms {
    Some(cap) if cap <= 0L =>
      return Err(
        decl_error(
          "invalid_session_ttl",
          location,
          "absolute cap \{cap} ms is not positive",
          "declare a positive absolute cap",
        ),
      )
    _ => ()
  }
  if options.sliding && options.ttl_ms is None {
    return Err(
      decl_error(
        "invalid_session_ttl", location, "sliding renewal is declared without a ttl to renew to",
        "declare ttl_ms beside sliding renewal",
      ),
    )
  }
  Ok(())
}

///|
fn session_cookie_attrs(
  options : SessionOptions,
  http_only : Bool,
) -> @backend.CookieAttrs {
  @backend.cookie_attrs(
    path=options.path,
    http_only~,
    same_site=options.same_site,
    secure=options.secure,
    max_age_seconds=options.ttl_ms.map(fn(ttl) { ttl / 1000L }),
  )
}

///|
pub fn SessionManager::new(
  options : SessionOptions,
  store : &@stores.SessionStore,
) -> Result[SessionManager, @validation.DeclarationError] {
  match check_session_options(options) {
    Err(error) => Err(error)
    Ok(_) =>
      Ok({
        options,
        store: { val: Some(store), },
        declared_scope: None,
        instance: @core.Instance::new(),
      })
  }
}

///|
/// A manager whose store binds later (A-07). The scope is declared
/// now, requirements can be declared now, and the capability
/// instance is stable from construction.
pub fn SessionManager::deferred(
  options : SessionOptions,
  scope : @stores.Scope,
) -> Result[SessionManager, @validation.DeclarationError] {
  match check_session_options(options) {
    Err(error) => Err(error)
    Ok(_) =>
      Ok({
        options,
        store: { val: None, },
        declared_scope: Some(scope),
        instance: @core.Instance::new(),
      })
  }
}

///|
// Trait objects are {self, method_table} wrappers in the JS
// backend, so identity of the underlying store is identity of
// `self`; a fresh wrapper around the same store must count as the
// same store for the deferred bind rule (A-07).
extern "js" fn same_store_object(
  a : &@stores.SessionStore,
  b : &@stores.SessionStore,
) -> Bool =
  #| (a, b) => a.self !== undefined && a.self === b.self

///|
/// Binds the deferred store once. Rebinding the same store is a
/// no-op; a different store or a scope mismatch is a declaration
/// error (A-07).
pub fn SessionManager::bind(
  self : SessionManager,
  store : &@stores.SessionStore,
) -> Result[Unit, @validation.DeclarationError] {
  match self.declared_scope {
    Some(declared) if store.scope() != declared =>
      return Err(
        decl_error(
          "scope_mismatch",
          "deferred session manager",
          "declared scope is \{declared.to_string()} but the bound store declares \{store.scope().to_string()}",
          "bind a store whose scope matches the declaration",
        ),
      )
    _ => ()
  }
  match self.store.val {
    Some(existing) =>
      if same_store_object(existing, store) {
        Ok(())
      } else {
        Err(
          decl_error(
            "already_bound", "deferred session manager", "the session store is already bound to a different store",
            "bind each deferred manager exactly once",
          ),
        )
      }
    None => {
      self.store.val = Some(store)
      Ok(())
    }
  }
}

///|
pub fn SessionManager::instance(self : SessionManager) -> @core.Instance {
  self.instance
}

///|
pub fn SessionManager::store_scope(self : SessionManager) -> @stores.Scope {
  match self.store.val {
    Some(store) => store.scope()
    None => self.declared_scope.unwrap_or(@stores.Scope::Process)
  }
}

///|
pub fn SessionManager::cookie_name(self : SessionManager) -> String {
  self.options.cookie_name
}

///|
fn SessionManager::bound_store(
  self : SessionManager,
) -> Result[&@stores.SessionStore, @stores.StoreError] {
  match self.store.val {
    Some(store) => Ok(store)
    None =>
      Err(
        @stores.StoreError::Unavailable(
          "deferred session manager used before binding; declared scope is " +
          self.store_scope().to_string(),
        ),
      )
  }
}

///|
async fn SessionManager::sign_with(
  _self : SessionManager,
  secret : Bytes,
  id : String,
) -> String {
  @backend.base64url_encode(@backend.hmac_sha256(secret, @utf8.encode(id)))
}

///|
async fn SessionManager::csrf_token_for(
  self : SessionManager,
  id : String,
) -> String {
  @backend.base64url_encode(
    @backend.hmac_sha256(self.options.secret, @utf8.encode("csrf:" + id)),
  )
}

///|
async fn SessionManager::cookie_pair(
  self : SessionManager,
  id : String,
) -> Array[String] {
  let signature = self.sign_with(self.options.secret, id)
  let csrf = self.csrf_token_for(id)
  [
    @backend.render_set_cookie(
      self.options.cookie_name,
      id + "." + signature,
      session_cookie_attrs(self.options, true),
    ),
    @backend.render_set_cookie(
      self.options.csrf_cookie_name,
      csrf,
      session_cookie_attrs(self.options, false),
    ),
  ]
}

///|
pub fn SessionManager::clearing_cookies(self : SessionManager) -> Array[String] {
  [
    @backend.render_clearing_cookie(
      self.options.cookie_name,
      session_cookie_attrs(self.options, true),
    ),
    @backend.render_clearing_cookie(
      self.options.csrf_cookie_name,
      session_cookie_attrs(self.options, false),
    ),
  ]
}
