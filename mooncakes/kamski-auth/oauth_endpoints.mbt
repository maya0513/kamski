/// OAuth authorize and callback endpoints (A-19).

///|
fn OAuthFlow::redirect_uri(self : OAuthFlow) -> String {
  match @backend.absolute_url(Some(self.site), self.callback_path) {
    Ok(url) => url
    Err(error) => abort("oauth redirect uri rejected: \{error.message()}")
  }
}

///|
fn OAuthFlow::state_cookie(self : OAuthFlow, state : String) -> String {
  @backend.render_set_cookie(
    self.state_cookie_name,
    state,
    @backend.cookie_attrs(
      path=self.callback_path,
      http_only=true,
      same_site=@backend.SameSite::Lax,
      secure=true,
      max_age_seconds=Some(self.state_ttl_ms / 1000L),
    ),
  )
}

///|
fn OAuthFlow::clearing_state_cookie(self : OAuthFlow) -> String {
  @backend.render_clearing_cookie(
    self.state_cookie_name,
    @backend.cookie_attrs(
      path=self.callback_path,
      http_only=true,
      same_site=@backend.SameSite::Lax,
      secure=true,
    ),
  )
}

///|
pub fn OAuthFlow::authorize_endpoint(
  self : OAuthFlow,
  path~ : String = "/auth/login",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  let flow = self
  @backend.endpoint(
    method=@core.Method::Get,
    path~,
    input=@backend.no_input(),
    output=@backend.OutputDecl::RedirectOutput,
    auth=@backend.AuthDecl::Public,
    status=302,
    handler=async fn(context) {
      let state = @backend.base64url_encode((flow.random)(32))
      let verifier = @backend.base64url_encode((flow.random)(32))
      let challenge = @backend.base64url_encode(
        @backend.sha256(@utf8.encode(verifier)),
      )
      let stored = obj([
        ("verifier", str(verifier)),
        ("provider", str(flow.provider.name)),
      ])
      match
        flow.state_store.put(
          "oauth:" + state,
          stored,
          flow.state_ttl_ms,
          context.now_ms,
        ) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(_) => ()
      }
      let pairs : Array[(String, String)] = [
        ("response_type", "code"),
        ("client_id", flow.provider.client_id),
        ("redirect_uri", flow.redirect_uri()),
        ("state", state),
        ("code_challenge", challenge),
        ("code_challenge_method", "S256"),
      ]
      if !flow.provider.scopes.is_empty() {
        pairs.push(("scope", flow.provider.scopes.join(" ")))
      }
      for pair in flow.provider.extra_params {
        pairs.push(pair)
      }
      let separator = if flow.provider.authorization_url.contains("?") {
        "&"
      } else {
        "?"
      }
      @backend.redirect_response(
        flow.provider.authorization_url + separator + form_encode(pairs),
      ).with_cookie(flow.state_cookie(state))
    },
  )
}

///|
pub fn OAuthFlow::callback_endpoint(
  self : OAuthFlow,
  rate_limits~ : Array[@backend.RateLimitDecl],
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "oauth callback endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let flow = self
  let query_schema = match
    @validation.object_schema([
      ("code", @validation.optional_schema(string_schema_unbounded())),
      ("state", @validation.optional_schema(string_schema_unbounded())),
      ("error", @validation.optional_schema(string_schema_unbounded())),
    ]) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @backend.endpoint(
    method=@core.Method::Get,
    path=flow.callback_path,
    input=@backend.no_input(query=Some(query_schema)),
    output=@backend.OutputDecl::RedirectOutput,
    auth=@backend.AuthDecl::Public,
    status=302,
    rate_limits~,
    handler=async fn(context) {
      let failure = @backend.redirect_response(flow.failure_path).with_cookie(
        flow.clearing_state_cookie(),
      )
      let code = json_string(@validation.json_field(context.query, "code"))
      let state = json_string(@validation.json_field(context.query, "state"))
      let provider_error = json_string(
        @validation.json_field(context.query, "error"),
      )
      let (code, state) = match (code, state, provider_error) {
        (Some(code), Some(state), None) => (code, state)
        _ => return failure
      }
      // The browser must present the state cookie, and the state
      // is taken before any exchange so it cannot replay.
      let cookies = @backend.cookie_values(
        context.request.headers,
        flow.state_cookie_name,
      )
      let cookie_ok = match cookies {
        [presented] => @backend.constant_time_equal_text(presented, state)
        _ => false
      }
      if !cookie_ok {
        return failure
      }
      let stored = match
        flow.state_store.take("oauth:" + state, context.now_ms) {
        Err(_) => return failure
        Ok(None) => return failure
        Ok(Some(stored)) => stored
      }
      let verifier = match
        json_string(@validation.json_field(stored, "verifier")) {
        Some(verifier) => verifier
        None => return failure
      }
      if json_string(@validation.json_field(stored, "provider")) !=
        Some(flow.provider.name) {
        return failure
      }
      let form : Array[(String, String)] = [
        ("grant_type", "authorization_code"),
        ("code", code),
        ("redirect_uri", flow.redirect_uri()),
        ("client_id", flow.provider.client_id),
        ("code_verifier", verifier),
      ]
      match flow.provider.client_secret {
        Some(secret) => form.push(("client_secret", secret))
        None => ()
      }
      let exchanged = (flow.http)({
        method: "POST",
        url: flow.provider.token_url,
        headers: [
          ("content-type", "application/x-www-form-urlencoded"),
          ("accept", "application/json"),
        ],
        body: form_encode(form),
      }) catch {
        _ => return failure
      }
      let token_body = match exchanged {
        Ok(response) if response.status >= 200 && response.status < 300 =>
          response.body
        _ => return failure
      }
      let identity = (flow.identify)(token_body) catch { _ => return failure }
      let identity = match identity {
        Some(identity) => identity
        None => return failure
      }
      // The presented session dies before the new one is issued,
      // exactly like password login (A-19).
      match flow.manager.destroy(context.request, context.now_ms) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(_) => ()
      }
      let data = merge_object(identity.session_data, [
        ("user_id", str(identity.user_id)),
        ("principal", str(identity.user_id)),
        ("epoch", @json.Json::number(identity.epoch.to_double())),
      ])
      let grant = match flow.manager.create(data, context.now_ms) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(grant) => grant
      }
      @backend.redirect_response(flow.success_path)
      .with_cookie(flow.clearing_state_cookie())
      .with_cookies(grant.set_cookies)
    },
  )
}
