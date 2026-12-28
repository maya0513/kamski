/// OAuth authorization-code flow with PKCE (A-19). The provider is
/// a declaration plus an HTTP client seam; connecting a real
/// provider lives outside the core. State is one-time in the auth
/// state store and bound to the browser by an HttpOnly cookie, and
/// every callback problem fails closed to the failure path with no
/// session issued.

///|
pub(all) struct OAuthProvider {
  name : String
  authorization_url : String
  token_url : String
  client_id : String
  client_secret : String?
  scopes : Array[String]
  extra_params : Array[(String, String)]
}

///|
fn check_provider_url(
  url : String,
  field : String,
) -> Result[Unit, @validation.DeclarationError] {
  let location = "oauth provider"
  let lowered = url.to_lower()
  if url.contains("#") || url.contains(" ") {
    return Err(
      decl_error(
        "unsafe_oauth_url",
        location,
        "\{field} \{url} carries a fragment or space",
        "declare a plain https URL without a fragment",
      ),
    )
  }
  let authority = if lowered.has_prefix("https://") {
    url[8:].to_owned()
  } else if lowered.has_prefix("http://") {
    let rest = url[7:].to_owned()
    let host = rest.split("/").next().unwrap_or("").to_owned()
    if host == "localhost" ||
      host.has_prefix("localhost:") ||
      host == "127.0.0.1" ||
      host.has_prefix("127.0.0.1:") {
      rest
    } else {
      return Err(
        decl_error(
          "unsafe_oauth_url",
          location,
          "\{field} \{url} is plain http outside localhost",
          "declare an https provider URL",
        ),
      )
    }
  } else {
    return Err(
      decl_error(
        "unsafe_oauth_url",
        location,
        "\{field} \{url} is not an http(s) URL",
        "declare an https provider URL",
      ),
    )
  }
  if authority.contains("@") {
    return Err(
      decl_error(
        "unsafe_oauth_url",
        location,
        "\{field} \{url} embeds credentials",
        "declare the provider URL without userinfo",
      ),
    )
  }
  Ok(())
}

///|
pub fn oauth_provider(
  name~ : String,
  authorization_url~ : String,
  token_url~ : String,
  client_id~ : String,
  client_secret~ : String? = None,
  scopes~ : Array[String] = [],
  extra_params~ : Array[(String, String)] = [],
) -> Result[OAuthProvider, @validation.DeclarationError] {
  let location = "oauth provider"
  if name.is_empty() || client_id.is_empty() {
    return Err(
      decl_error(
        "invalid_oauth_provider", location, "provider name and client id must be named",
        "declare the provider name and client id",
      ),
    )
  }
  match check_provider_url(authorization_url, "authorization_url") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match check_provider_url(token_url, "token_url") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let reserved = [
    "response_type", "client_id", "redirect_uri", "scope", "state", "code_challenge",
    "code_challenge_method", "code", "grant_type", "code_verifier", "client_secret",
  ]
  for (key, _) in extra_params {
    if reserved.contains(key) {
      return Err(
        decl_error(
          "reserved_oauth_parameter",
          location,
          "extra parameter \{key} is owned by the framework",
          "remove \{key} from extra_params; it is set from the declaration",
        ),
      )
    }
  }
  Ok({
    name,
    authorization_url,
    token_url,
    client_id,
    client_secret,
    scopes: scopes.copy(),
    extra_params: extra_params.copy(),
  })
}

///|
pub(all) struct OAuthHttpRequest {
  method : String
  url : String
  headers : Array[(String, String)]
  body : String
}

///|
pub(all) struct OAuthHttpResponse {
  status : Int32
  body : @json.Json
}

///|
/// What the identity seam returns: the account to sign in, or None
/// to reject the identity. Session data and epoch ride along like
/// password login.
pub(all) struct OAuthIdentity {
  user_id : String
  epoch : Int64
  session_data : @json.Json
}

///|
pub fn oauth_identity(
  user_id~ : String,
  session_data~ : @json.Json,
  epoch~ : Int64 = 0L,
) -> OAuthIdentity {
  { user_id, epoch, session_data, }
}

///|
pub struct OAuthFlow {
  provider : OAuthProvider
  manager : SessionManager
  state_store : &@stores.AuthStateStore
  site : @core.SiteOrigin
  callback_path : String
  success_path : String
  failure_path : String
  state_cookie_name : String
  state_ttl_ms : Int64
  http : async (OAuthHttpRequest) -> Result[OAuthHttpResponse, String]
  identify : async (@json.Json) -> OAuthIdentity?
  random : (Int32) -> Bytes
}

///|
pub fn oauth_flow(
  provider~ : OAuthProvider,
  manager~ : SessionManager,
  state_store~ : &@stores.AuthStateStore,
  site~ : @core.SiteOrigin,
  http~ : async (OAuthHttpRequest) -> Result[OAuthHttpResponse, String],
  identify~ : async (@json.Json) -> OAuthIdentity?,
  callback_path~ : String = "/auth/callback",
  success_path~ : String = "/",
  failure_path~ : String = "/login",
  state_cookie_name~ : String = "kamski_oauth_state",
  state_ttl_ms~ : Int64 = 600000L,
  random~ : (Int32) -> Bytes = @backend.random_bytes,
) -> Result[OAuthFlow, @validation.DeclarationError] {
  let location = "oauth flow"
  for path in [callback_path, success_path, failure_path] {
    if safe_return_path(path, "/") != path {
      return Err(
        decl_error(
          "invalid_oauth_path",
          location,
          "path \{path} is not a same-origin path",
          "declare absolute paths that are not protocol-relative",
        ),
      )
    }
  }
  if state_ttl_ms <= 0L {
    return Err(
      decl_error(
        "invalid_oauth_ttl",
        location,
        "state ttl \{state_ttl_ms} ms is not positive",
        "declare a positive state ttl",
      ),
    )
  }
  let attrs = @backend.cookie_attrs(
    path=callback_path,
    http_only=true,
    same_site=@backend.SameSite::Lax,
    secure=true,
  )
  match @backend.check_cookie_name(state_cookie_name, attrs, location) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  Ok({
    provider,
    manager,
    state_store,
    site,
    callback_path,
    success_path,
    failure_path,
    state_cookie_name,
    state_ttl_ms,
    http,
    identify,
    random,
  })
}
