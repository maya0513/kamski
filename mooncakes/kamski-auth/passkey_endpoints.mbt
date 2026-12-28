/// Passkey registration and authentication endpoints (A-20).

///|
fn b64_field(body : @json.Json, name : String) -> Bytes? {
  json_string(@validation.json_field(body, name)).bind(fn(text) {
    @backend.base64url_decode(text)
  })
}

///|
pub fn PasskeyFlow::register_challenge_endpoint(
  self : PasskeyFlow,
  path~ : String = "/passkey/register/challenge",
  origin_scheme~ : String = "https",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  let flow = self
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.no_input(),
    output=@backend.OutputDecl::JsonOutput(challenge_schema()),
    auth=@backend.AuthDecl::Requirements(
      logout_requirements(flow.manager, origin_scheme~),
    ),
    handler=async fn(context) {
      let session = resolved_session(context.resolved).unwrap_or(
        @json.Json::null(),
      )
      let data = @validation.json_field(session, "data").unwrap_or(
        @json.Json::null(),
      )
      let user_id = json_string(@validation.json_field(data, "user_id")).unwrap_or(
        "",
      )
      match flow.issue_challenge("register", user_id, context.now_ms) {
        Err(error) => @backend.fail_handler(error.message())
        Ok(challenge) =>
          @backend.json_response(obj([("challenge", str(challenge))]))
      }
    },
  )
}

///|
pub fn PasskeyFlow::register_endpoint(
  self : PasskeyFlow,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/passkey/register",
  origin_scheme~ : String = "https",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "passkey registration endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let flow = self
  let body_schema = match
    @validation.object_schema([
      ("credential_id", string_schema_unbounded()),
      ("client_data_json", string_schema_unbounded()),
      ("attestation_object", string_schema_unbounded()),
    ]) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.json_input(body_schema),
    output=@backend.OutputDecl::JsonOutput(ok_schema()),
    auth=@backend.AuthDecl::Requirements(
      logout_requirements(flow.manager, origin_scheme~),
    ),
    errors=[@backend.declared_error(400, error_schema())],
    rate_limits~,
    handler=async fn(context) {
      let session = resolved_session(context.resolved).unwrap_or(
        @json.Json::null(),
      )
      let data = @validation.json_field(session, "data").unwrap_or(
        @json.Json::null(),
      )
      let user_id = json_string(@validation.json_field(data, "user_id")).unwrap_or(
        "",
      )
      let client_data = b64_field(context.body, "client_data_json")
      let attestation = b64_field(context.body, "attestation_object")
      let (client_data, attestation) = match (client_data, attestation) {
        (Some(client_data), Some(attestation)) => (client_data, attestation)
        _ => return passkey_failed()
      }
      let taken = flow.take_challenge(
        client_data,
        "webauthn.create",
        context.now_ms,
      )
      let challenge_user = match taken {
        Some((challenge_user, _)) => challenge_user
        None => return passkey_failed()
      }
      if challenge_user != user_id {
        return passkey_failed()
      }
      let auth_data = match check_none_attestation(attestation) {
        Some(auth_data) => auth_data
        None => return passkey_failed()
      }
      let parsed = match flow.check_authenticator_data(auth_data) {
        Some(parsed) => parsed
        None => return passkey_failed()
      }
      let (credential_id, public_key) = match
        (parsed.credential_id, parsed.public_key_cose) {
        (Some(id), Some(key)) => (@backend.base64url_encode(id), key)
        _ => return passkey_failed()
      }
      if json_string(@validation.json_field(context.body, "credential_id")) !=
        Some(credential_id) {
        return passkey_failed()
      }
      // The key must be a shape verification can use later;
      // storing an unusable key would fail every future login.
      guard cbor_decode(public_key) is Some(key) else {
        return passkey_failed()
      }
      let alg = key.map_get(CborInt(3L)).bind(fn(v) { v.as_int() })
      if alg != Some(-7L) && alg != Some(-257L) {
        return passkey_failed()
      }
      let saved = (flow.save_credential)(
        passkey_credential(
          credential_id~,
          public_key_cose=public_key,
          user_id~,
          sign_count=parsed.sign_count,
        ),
      ) catch {
        error => Err("\{error}")
      }
      match saved {
        Err(_) => passkey_failed()
        Ok(_) =>
          @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      }
    },
  )
}

///|
pub fn PasskeyFlow::authenticate_challenge_endpoint(
  self : PasskeyFlow,
  path~ : String = "/passkey/authenticate/challenge",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  let flow = self
  @backend.endpoint(
    method=@core.Method::Post,
    path~,
    input=@backend.no_input(),
    output=@backend.OutputDecl::JsonOutput(challenge_schema()),
    auth=@backend.AuthDecl::Public,
    handler=async fn(context) {
      match flow.issue_challenge("authenticate", "", context.now_ms) {
        Err(error) => @backend.fail_handler(error.message())
        Ok(challenge) =>
          @backend.json_response(obj([("challenge", str(challenge))]))
      }
    },
  )
}

///|
pub fn PasskeyFlow::authenticate_endpoint(
  self : PasskeyFlow,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/passkey/authenticate",
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "passkey authentication endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let flow = self
  let body_schema = match
    @validation.object_schema([
      ("credential_id", string_schema_unbounded()),
      ("client_data_json", string_schema_unbounded()),
      ("authenticator_data", string_schema_unbounded()),
      ("signature", string_schema_unbounded()),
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
    handler=async fn(context) {
      let credential_id = json_string(
        @validation.json_field(context.body, "credential_id"),
      ).unwrap_or("")
      let client_data = b64_field(context.body, "client_data_json")
      let auth_data = b64_field(context.body, "authenticator_data")
      let signature = b64_field(context.body, "signature")
      let (client_data, auth_data, signature) = match
        (client_data, auth_data, signature) {
        (Some(client_data), Some(auth_data), Some(signature)) =>
          (client_data, auth_data, signature)
        _ => return passkey_failed()
      }
      let taken = flow.take_challenge(
        client_data,
        "webauthn.get",
        context.now_ms,
      )
      let client_hash = match taken {
        Some((_, client_hash)) => client_hash
        None => return passkey_failed()
      }
      let parsed = match flow.check_authenticator_data(auth_data) {
        Some(parsed) => parsed
        None => return passkey_failed()
      }
      let credential = (flow.find_credential)(credential_id) catch {
        _ => return passkey_failed()
      }
      let credential = match credential {
        Some(credential) => credential
        None => return passkey_failed()
      }
      // A sign count that does not advance past a stored non-zero
      // count suggests a cloned authenticator.
      if credential.sign_count > 0L &&
        parsed.sign_count <= credential.sign_count {
        return passkey_failed()
      }
      let signed : Array[Byte] = []
      for byte in auth_data {
        signed.push(byte)
      }
      for byte in client_hash {
        signed.push(byte)
      }
      let verified = verify_passkey_assertion(
        credential.public_key_cose,
        signature,
        Bytes::from_array(signed[:]),
      )
      if !verified {
        return passkey_failed()
      }
      let identity = (flow.session_for)(credential) catch {
        _ => return passkey_failed()
      }
      let identity = match identity {
        Some(identity) => identity
        None => return passkey_failed()
      }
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
      @backend.json_response(obj([("ok", @json.Json::boolean(true))])).with_cookies(
        grant.set_cookies,
      )
    },
  )
}
