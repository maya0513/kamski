/// Login and logout endpoints (A-10). Credential failure is one
/// unified answer; the unknown-account side pays a dummy
/// verification so cost does not distinguish it. A presented
/// existing session is destroyed before the new one is issued, and
/// no cookie exists until the store write succeeds.

///|
pub(all) struct LoginAccount {
  user_id : String
  password_hash : String?
  epoch : Int64
  session_data : @json.Json
}

///|
pub fn login_account(
  user_id~ : String,
  password_hash~ : String?,
  session_data~ : @json.Json,
  epoch~ : Int64 = 0L,
) -> LoginAccount {
  { user_id, password_hash, epoch, session_data, }
}

///|
/// A return path is same-origin only: an absolute path that is not
/// protocol-relative, with no backslash or control characters.
/// Anything else is replaced by the declared default (A-10).
pub fn safe_return_path(path : String, default_path : String) -> String {
  let valid = path.has_prefix("/") &&
    !path.has_prefix("//") &&
    !path.contains("\\") &&
    path.all(fn(c) { c.to_int() > 0x20 && c.to_int() != 0x7f })
  if valid {
    path
  } else {
    default_path
  }
}

///|
/// The sign-in path carrying a validated next parameter (A-10).
pub fn sign_in_path(
  sign_in : String,
  next : String?,
  default_path : String,
) -> String {
  match next {
    None => sign_in
    Some(path) =>
      sign_in +
      "?next=" +
      percent_encode_component(safe_return_path(path, default_path))
  }
}

///|
fn error_schema() -> @validation.Schema {
  match @validation.object_schema([("error", string_schema_unbounded())]) {
    Ok(schema) => schema
    Err(error) => abort("error schema rejected: \{error.message()}")
  }
}

///|
fn string_schema_unbounded() -> @validation.Schema {
  match @validation.string_schema(min_length=1, max_length=256) {
    Ok(schema) => schema
    Err(error) => abort("string schema rejected: \{error.message()}")
  }
}

///|
fn ok_schema() -> @validation.Schema {
  match @validation.object_schema([("ok", @validation.boolean_schema())]) {
    Ok(schema) => schema
    Err(error) => abort("ok schema rejected: \{error.message()}")
  }
}

///|
fn login_output_schema() -> @validation.Schema {
  match
    @validation.object_schema([
      ("ok", @validation.boolean_schema()),
      ("return_to", string_schema_unbounded()),
    ]) {
    Ok(schema) => schema
    Err(error) => abort("login output schema rejected: \{error.message()}")
  }
}

///|
pub fn login_endpoint(
  manager~ : SessionManager,
  hasher~ : PasswordHasher,
  find_account~ : async (String) -> LoginAccount?,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/login",
  default_return_path~ : String = "/",
  email_schema~ : @validation.Schema? = None,
  on_rehash~ : (async (String, String) -> Result[Unit, String])? = None,
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "login endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  if safe_return_path(default_return_path, "/") != default_return_path {
    return Err(
      decl_error(
        "invalid_return_path",
        "login endpoint",
        "default return path \{default_return_path} is not a same-origin path",
        "declare an absolute path that is not protocol-relative",
      ),
    )
  }
  let body_schema = match
    @validation.object_schema([
      ("email", email_schema.unwrap_or(@validation.email_schema())),
      ("password", string_schema_unbounded()),
      ("return_to", @validation.optional_schema(string_schema_unbounded())),
    ]) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.json_input(body_schema),
    output=@backend.OutputDecl::JsonOutput(login_output_schema()),
    auth=@backend.AuthDecl::Public,
    errors=[@backend.declared_error(401, error_schema())],
    rate_limits~,
    key_input_redact=["password"],
    handler=async fn(context) {
      let email = normalize_email(
        json_string(@validation.json_field(context.body, "email")).unwrap_or(""),
      )
      let password = json_string(
        @validation.json_field(context.body, "password"),
      ).unwrap_or("")
      let account = find_account(email) catch {
        error => return @backend.fail_handler("\{error}")
      }
      let verified = match account {
        Some(found) =>
          match found.password_hash {
            Some(stored) =>
              match hasher.verify(password, stored) {
                Ok(result) => result
                Err(failure) => return @backend.fail_handler(failure.message())
              }
            None => hasher.verify_dummy(password)
          }
        None => hasher.verify_dummy(password)
      }
      let account = match (account, verified) {
        (Some(found), true) => found
        _ =>
          return @backend.declared_error_response(
            401,
            obj([("error", str("invalid_credentials"))]),
          )
      }
      // A weaker stored hash is upgraded on the way in; a failed
      // upgrade write fails the login rather than silently keeping
      // the weak hash (A-11).
      match (account.password_hash, on_rehash) {
        (Some(stored), Some(upgrade)) if hasher.needs_rehash(stored) => {
          let fresh = match hasher.hash(password) {
            Ok(fresh) => fresh
            Err(failure) => return @backend.fail_handler(failure.message())
          }
          let written = upgrade(account.user_id, fresh) catch {
            error => Err("\{error}")
          }
          match written {
            Ok(_) => ()
            Err(message) => return @backend.fail_handler(message)
          }
        }
        _ => ()
      }
      // The presented session dies before the new one is issued,
      // so a fixated session cannot survive login (A-10).
      match manager.destroy(context.request, context.now_ms) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(_) => ()
      }
      let data = merge_object(account.session_data, [
        ("user_id", str(account.user_id)),
        ("principal", str(account.user_id)),
        ("epoch", @json.Json::number(account.epoch.to_double())),
      ])
      let grant = match manager.create(data, context.now_ms) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(grant) => grant
      }
      let return_to = safe_return_path(
        json_string(@validation.json_field(context.body, "return_to")).unwrap_or(
          default_return_path,
        ),
        default_return_path,
      )
      @backend.json_response(
        obj([("ok", @json.Json::boolean(true)), ("return_to", str(return_to))]),
      ).with_cookies(grant.set_cookies)
    },
  )
}

///|
/// Logout (A-10): session and CSRF requirements, the app hook runs
/// first, and hook failure still destroys the session and clears
/// both cookies. No rate limit is declared; limiting sign-out only
/// blocks it.
pub fn logout_endpoint(
  manager~ : SessionManager,
  path~ : String = "/logout",
  origin_scheme~ : String = "https",
  on_logout~ : (async (@json.Json) -> Unit)? = None,
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.no_input(),
    output=@backend.OutputDecl::JsonOutput(ok_schema()),
    auth=@backend.AuthDecl::Requirements(
      logout_requirements(manager, origin_scheme~),
    ),
    handler=async fn(context) {
      let session = resolved_session(context.resolved).unwrap_or(
        @json.Json::null(),
      )
      match on_logout {
        Some(hook) => hook(session) catch { _ => () }
        None => ()
      }
      let id = json_string(@validation.json_field(session, "id")).unwrap_or("")
      match manager.destroy_by_id(id) {
        Err(error) => @backend.fail_handler(error.message())
        Ok(cookies) =>
          @backend.json_response(obj([("ok", @json.Json::boolean(true))])).with_cookies(
            cookies,
          )
      }
    },
  )
}
