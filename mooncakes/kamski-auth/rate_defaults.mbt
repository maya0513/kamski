/// Recommended rate-limit defaults for credential endpoints
/// (A-21). Budgets are starting points the application can replace;
/// declaring none at all is a declaration error. Bucket keys are
/// hashed by the backend gate (B-18), so the email or session id
/// used as key material never reaches the store raw.

///|
fn email_key(context : @backend.KeyContext) -> Result[String, String] {
  let body = @validation.json_field(context.input, "body")
  match json_string(body.bind(fn(b) { @validation.json_field(b, "email") })) {
    Some(email) => Ok("email:" + normalize_email(email))
    None => Err("rate limit key needs the validated email field")
  }
}

///|
fn build_limit(
  store : &@stores.RateLimitStore,
  limit : Int32,
  window_seconds : Int64,
  key : @backend.RateKey,
  counting : @backend.RateCounting,
  reset_on_success : Bool,
) -> @backend.RateLimitDecl {
  // The recommended values are within the declared ranges by
  // construction; a failure here is a framework bug, not input.
  match
    @backend.rate_limit(
      store~,
      limit~,
      window_seconds~,
      key~,
      counting~,
      reset_on_success~,
    ) {
    Ok(decl) => decl
    Err(error) => abort("recommended rate limit rejected: \{error.message()}")
  }
}

///|
pub fn login_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      10,
      900L,
      @backend.RateKey::CustomKey(fn(context) { email_key(context) }),
      @backend.RateCounting::CountFailures,
      true,
    ),
    build_limit(
      store,
      300,
      900L,
      @backend.RateKey::IpKey(@backend.MissingIp::SharedBucket),
      @backend.RateCounting::CountRequests,
      false,
    ),
  ]
}

///|
pub fn reset_request_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      5,
      3600L,
      @backend.RateKey::CustomKey(fn(context) { email_key(context) }),
      @backend.RateCounting::CountRequests,
      false,
    ),
    build_limit(
      store,
      60,
      3600L,
      @backend.RateKey::IpKey(@backend.MissingIp::SharedBucket),
      @backend.RateCounting::CountRequests,
      false,
    ),
  ]
}

///|
pub fn reset_confirm_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      10,
      900L,
      @backend.RateKey::IpKey(@backend.MissingIp::SharedBucket),
      @backend.RateCounting::CountFailures,
      true,
    ),
  ]
}

///|
pub fn password_change_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      10,
      900L,
      @backend.RateKey::SessionKey,
      @backend.RateCounting::CountFailures,
      true,
    ),
  ]
}

///|
pub fn oauth_callback_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      30,
      900L,
      @backend.RateKey::IpKey(@backend.MissingIp::SharedBucket),
      @backend.RateCounting::CountRequests,
      false,
    ),
  ]
}

///|
pub fn passkey_rate_limits(
  store : &@stores.RateLimitStore,
) -> Array[@backend.RateLimitDecl] {
  [
    build_limit(
      store,
      30,
      900L,
      @backend.RateKey::IpKey(@backend.MissingIp::SharedBucket),
      @backend.RateCounting::CountFailures,
      true,
    ),
  ]
}
