/// Password reset (A-14, A-15, A-18). The token is 32 CSPRNG
/// bytes; only its SHA-256 hash is stored. Issue and redeem are
/// single atomic store steps, and the mail link is built from the
/// declared site only, never from the Host header.

///|
pub(all) struct ResetAccount {
  user_id : String
  email : String
}

///|
pub fn reset_account(user_id~ : String, email~ : String) -> ResetAccount {
  { user_id, email, }
}

///|
pub fn reset_request_endpoint(
  store~ : &@stores.PasswordResetStore,
  site~ : @core.SiteOrigin?,
  find_account~ : async (String) -> ResetAccount?,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/password/reset",
  confirm_path~ : String = "/password/reset/confirm",
  token_ttl_ms~ : Int64 = 3600000L,
  mail_subject~ : String = "Reset your password",
  mail_body~ : ((String) -> String)? = None,
  after_issue~ : (async (String) -> Unit)? = None,
  random~ : (Int32) -> Bytes = @backend.random_bytes,
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "password reset request endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match
    check_password_store(
      store.scope(),
      store.atomicity(),
      "password reset request endpoint",
    ) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  if token_ttl_ms <= 0L {
    return Err(
      decl_error(
        "invalid_reset_ttl",
        "password reset request endpoint",
        "token ttl \{token_ttl_ms} ms is not positive",
        "declare a positive token ttl",
      ),
    )
  }
  let body_schema = match
    @validation.object_schema([("email", string_schema_unbounded())]) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.json_input(body_schema),
    output=@backend.OutputDecl::JsonOutput(ok_schema()),
    auth=@backend.AuthDecl::Public,
    rate_limits~,
    handler=async fn(context) {
      let ok = @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      // No declared site rejects every request before any account
      // lookup, so the answer cannot distinguish accounts and no
      // link is built from the Host header (A-14).
      let origin = match site {
        Some(origin) => origin
        None =>
          return @backend.fail_handler(
            "password reset needs a declared site origin; no link is built from the Host header",
          )
      }
      let email = normalize_email(
        json_string(@validation.json_field(context.body, "email")).unwrap_or(""),
      )
      let account = find_account(email) catch {
        error => return @backend.fail_handler("\{error}")
      }
      let account = match account {
        Some(found) => found
        None => return ok
      }
      let token = @backend.base64url_encode(random(32))
      let token_hash = @backend.sha256_hex(@utf8.encode(token))
      let link = match
        @backend.absolute_url(
          Some(origin),
          confirm_path + "?token=" + percent_encode_component(token),
        ) {
        Ok(link) => link
        Err(error) => return @backend.fail_handler(error.message())
      }
      let body = match mail_body {
        Some(render) => render(link)
        None => "Reset your password: " + link
      }
      let mail = @stores.MailEntry::pending(
        id="reset-" + token_hash,
        idempotency_key="password-reset:" + token_hash,
        to=account.email,
        subject=mail_subject,
        body~,
        now_ms=context.now_ms,
      )
      match
        store.issue(
          account.user_id,
          token_hash,
          token_ttl_ms,
          context.now_ms,
          Some(mail),
        ) {
        Err(error) => @backend.fail_handler(error.message())
        Ok(_) => {
          match after_issue {
            Some(hook) =>
              hook(account.user_id) catch {
                error => return @backend.fail_handler("\{error}")
              }
            None => ()
          }
          ok
        }
      }
    },
  )
}

///|
pub fn reset_confirm_endpoint(
  store~ : &@stores.PasswordResetStore,
  hasher~ : PasswordHasher,
  password_schema~ : @validation.Schema,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/password/reset/confirm",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "password reset confirm endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match
    check_password_store(
      store.scope(),
      store.atomicity(),
      "password reset confirm endpoint",
    ) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let body_schema = match
    @validation.object_schema([
      ("token", string_schema_unbounded()),
      ("password", password_schema),
    ]) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.json_input(body_schema),
    output=@backend.OutputDecl::JsonOutput(ok_schema()),
    auth=@backend.AuthDecl::Public,
    errors=[@backend.declared_error(400, error_schema())],
    rate_limits~,
    key_input_redact=["token", "password"],
    handler=async fn(context) {
      let token = json_string(@validation.json_field(context.body, "token")).unwrap_or(
        "",
      )
      let password = json_string(
        @validation.json_field(context.body, "password"),
      ).unwrap_or("")
      let fresh = match hasher.hash(password) {
        Ok(fresh) => fresh
        Err(failure) => return @backend.fail_handler(failure.message())
      }
      let token_hash = @backend.sha256_hex(@utf8.encode(token))
      match store.redeem(token_hash, fresh, context.now_ms) {
        Err(error) => @backend.fail_handler(error.message())
        Ok(None) =>
          @backend.declared_error_response(
            400,
            obj([("error", str("invalid_token"))]),
          )
        Ok(Some(_)) =>
          @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      }
    },
  )
}
