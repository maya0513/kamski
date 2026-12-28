/// Rate limit, idempotency, webhook, and CORS declarations
/// (B-17, B-20, B-24, B-26). Each constructor checks its own shape;
/// combinations are checked when the endpoint is declared.

///|
#derive(Eq, Debug)
pub(all) enum RateCounting {
  CountRequests
  CountFailures
}

///|
pub fn RateCounting::to_string(self : RateCounting) -> String {
  match self {
    CountRequests => "requests"
    CountFailures => "failures"
  }
}

///|
/// What an ip-keyed limit does when the client IP is unknown. There
/// is no skip: unknown IPs are either rejected or share one bucket
/// (B-19).
#derive(Eq, Debug)
pub(all) enum MissingIp {
  RejectMissingIp
  SharedBucket
}

///|
pub(all) struct KeyContext {
  request : @core.Request
  input : @json.Json
  resolved : @core.Resolved[@json.Json]
  client_ip : String?
  now_ms : Int64
}

///|
pub(all) enum RateKey {
  PrincipalKey
  IpKey(MissingIp)
  SessionKey
  CustomKey((KeyContext) -> Result[String, String] raise)
}

///|
pub fn RateKey::kind_name(self : RateKey) -> String {
  match self {
    PrincipalKey => "principal"
    IpKey(_) => "ip"
    SessionKey => "session"
    CustomKey(_) => "custom"
  }
}

///|
pub struct RateLimitDecl {
  limit : Int32
  window_seconds : Int64
  store : &@stores.RateLimitStore
  key : RateKey
  counting : RateCounting
  reset_on_success : Bool
}

///|
pub fn rate_limit(
  store~ : &@stores.RateLimitStore,
  limit~ : Int32,
  window_seconds~ : Int64,
  key~ : RateKey = PrincipalKey,
  counting~ : RateCounting = CountRequests,
  reset_on_success~ : Bool = false,
) -> Result[RateLimitDecl, @validation.DeclarationError] {
  if limit <= 0 {
    return Err(
      decl_error(
        "invalid_rate_limit",
        "rate limit",
        "limit \{limit} is not positive",
        "declare a positive limit count",
      ),
    )
  }
  if window_seconds <= 0L {
    return Err(
      decl_error(
        "invalid_rate_limit",
        "rate limit",
        "window \{window_seconds} seconds is not positive",
        "declare a positive window in seconds",
      ),
    )
  }
  Ok({ limit, window_seconds, store, key, counting, reset_on_success, })
}

///|
pub fn RateLimitDecl::counting(self : RateLimitDecl) -> RateCounting {
  self.counting
}

///|
pub fn RateLimitDecl::key(self : RateLimitDecl) -> RateKey {
  self.key
}

///|
pub fn RateLimitDecl::reset_on_success(self : RateLimitDecl) -> Bool {
  self.reset_on_success
}

///|
pub fn RateLimitDecl::store_scope(self : RateLimitDecl) -> @stores.Scope {
  self.store.scope()
}

///|
/// Endpoint idempotency declaration (B-20). Principal extraction,
/// pending and completed retention, the stored-response cap, and the
/// store are all declared; none has a guessed default.
pub struct IdempotencyDecl {
  store : &@stores.IdempotencyStore
  principal : (@core.Resolved[@json.Json]) -> Result[String, String] raise
  pending_ms : Int64
  completed_ms : Int64
  max_response_bytes : Int64
}

///|
pub fn idempotency(
  store~ : &@stores.IdempotencyStore,
  principal~ : (@core.Resolved[@json.Json]) -> Result[String, String] raise,
  pending_ms~ : Int64,
  completed_ms~ : Int64,
  max_response_bytes~ : Int64,
) -> Result[IdempotencyDecl, @validation.DeclarationError] {
  if pending_ms <= 0L {
    return Err(
      decl_error(
        "invalid_idempotency",
        "idempotency",
        "pending retention \{pending_ms} ms is not positive",
        "declare how long an in-flight claim is held, in milliseconds",
      ),
    )
  }
  if completed_ms < 0L {
    return Err(
      decl_error(
        "invalid_idempotency",
        "idempotency",
        "completed retention \{completed_ms} ms is negative",
        "declare a non-negative completed retention; zero re-executes",
      ),
    )
  }
  if max_response_bytes <= 0L {
    return Err(
      decl_error(
        "invalid_idempotency",
        "idempotency",
        "stored response cap \{max_response_bytes} bytes is not positive",
        "declare the largest response that may be stored for replay",
      ),
    )
  }
  Ok({ store, principal, pending_ms, completed_ms, max_response_bytes, })
}

///|
pub fn IdempotencyDecl::store_scope(self : IdempotencyDecl) -> @stores.Scope {
  self.store.scope()
}

///|
pub(all) struct WebhookContext {
  raw_body : Bytes
  signature : String
  headers : @core.Headers
  now_ms : Int64
}

///|
pub struct WebhookDecl {
  signature_header : String
  media_types : Array[String]
  verify : async (WebhookContext) -> Bool
}

///|
fn webhook_media_ok(media : String) -> Bool {
  media == "application/json" ||
  media == "+json" ||
  media == "application/x-www-form-urlencoded" ||
  media == "text/plain"
}

///|
/// Webhook declaration (B-24). The signature scheme belongs to the
/// application; the order (size limit, verify exact bytes, then
/// media type and validation) belongs to dispatch.
pub fn webhook(
  signature_header~ : String,
  verify~ : async (WebhookContext) -> Bool,
  media_types~ : Array[String] = ["application/json"],
) -> Result[WebhookDecl, @validation.DeclarationError] {
  let header = signature_header.to_lower()
  if !is_token(header) {
    return Err(
      decl_error(
        "invalid_webhook",
        "webhook",
        "signature header \{signature_header} is not a header name",
        "declare the header that carries the signature",
      ),
    )
  }
  if media_types.is_empty() {
    return Err(
      decl_error(
        "invalid_webhook", "webhook", "no media type is declared", "declare at least one of application/json, +json, application/x-www-form-urlencoded, text/plain",
      ),
    )
  }
  for media in media_types {
    if !webhook_media_ok(media.to_lower()) {
      return Err(
        decl_error(
          "invalid_webhook",
          "webhook",
          "media type \{media} cannot carry a webhook payload",
          "declare application/json, +json, application/x-www-form-urlencoded, or text/plain",
        ),
      )
    }
  }
  Ok({
    signature_header: header,
    media_types: media_types.map(fn(m) { m.to_lower() }),
    verify,
  })
}

///|
pub struct CorsDecl {
  origins : Array[String]
  credentials : Bool
  expose_headers : Array[String]
  max_age_seconds : Int64
}

///|
/// CORS declaration (B-26). Allow methods and headers are derived
/// from the endpoint declaration, never redeclared.
pub fn cors(
  origins~ : Array[String],
  credentials~ : Bool = false,
  expose_headers~ : Array[String] = [],
  max_age_seconds~ : Int64 = 0L,
) -> Result[CorsDecl, @validation.DeclarationError] {
  if origins.is_empty() {
    return Err(
      decl_error(
        "invalid_cors", "cors", "no origin is declared", "declare serialized http or https origins, or [\"*\"] alone",
      ),
    )
  }
  let wildcard = origins.contains("*")
  if wildcard && origins.length() > 1 {
    return Err(
      decl_error(
        "invalid_cors", "cors", "\"*\" is declared beside named origins", "declare [\"*\"] alone or named origins only",
      ),
    )
  }
  if wildcard && credentials {
    return Err(
      decl_error(
        "invalid_cors", "cors", "credentials are declared with the \"*\" origin",
        "name the origins when credentials are allowed",
      ),
    )
  }
  let normalized : Array[String] = []
  for origin in origins {
    if origin == "*" {
      normalized.push("*")
    } else {
      match @core.SiteOrigin::parse(origin) {
        Ok(parsed) => normalized.push(parsed.to_string())
        Err(_) =>
          return Err(
            decl_error(
              "invalid_cors",
              "cors",
              "origin \{origin} is not a serialized http or https origin",
              "declare origins like https://app.example.com with no path",
            ),
          )
      }
    }
  }
  if max_age_seconds < 0L || max_age_seconds > 86400L {
    return Err(
      decl_error(
        "invalid_cors",
        "cors",
        "maxAge \{max_age_seconds} is outside 0 to 86400 seconds",
        "declare a preflight cache lifetime within one day",
      ),
    )
  }
  let exposed : Array[String] = []
  for name in expose_headers {
    let lowered = name.to_lower()
    if !is_token(lowered) {
      return Err(
        decl_error(
          "invalid_cors",
          "cors",
          "exposed header \{name} is not a header name",
          "expose declared response headers by name",
        ),
      )
    }
    if exposed.contains(lowered) {
      return Err(
        decl_error(
          "invalid_cors",
          "cors",
          "exposed header \{lowered} is declared twice",
          "expose each header once",
        ),
      )
    }
    exposed.push(lowered)
  }
  Ok({
    origins: normalized,
    credentials,
    expose_headers: exposed,
    max_age_seconds,
  })
}
