/// Passkey ceremonies (A-20). Challenges are one-time auth state,
/// taken before verification so a failed attempt cannot replay.
/// Registration needs session and CSRF; authentication is public
/// and issues a session. Every ceremony failure is the same 400
/// `passkey_failed`. Credential storage belongs to the application
/// through the seams.

///|
pub struct PasskeyFlow {
  rp_id : String
  origin : String
  manager : SessionManager
  state_store : &@stores.AuthStateStore
  challenge_ttl_ms : Int64
  find_credential : async (String) -> PasskeyCredential?
  save_credential : async (PasskeyCredential) -> Result[Unit, String]
  session_for : async (PasskeyCredential) -> OAuthIdentity?
  random : (Int32) -> Bytes
}

///|
pub fn passkey_flow(
  rp_id~ : String,
  origin~ : String,
  manager~ : SessionManager,
  state_store~ : &@stores.AuthStateStore,
  find_credential~ : async (String) -> PasskeyCredential?,
  save_credential~ : async (PasskeyCredential) -> Result[Unit, String],
  session_for~ : async (PasskeyCredential) -> OAuthIdentity?,
  challenge_ttl_ms~ : Int64 = 300000L,
  random~ : (Int32) -> Bytes = @backend.random_bytes,
) -> Result[PasskeyFlow, @validation.DeclarationError] {
  let location = "passkey flow"
  if rp_id.is_empty() || rp_id.contains("/") || rp_id.contains(":") {
    return Err(
      decl_error(
        "invalid_rp_id",
        location,
        "rp id \{rp_id} is not a bare host name",
        "declare the relying party id as a host name",
      ),
    )
  }
  match @backend.parse_origin(origin) {
    Some(parts) if parts.scheme == "https" || parts.host == "localhost" => ()
    _ =>
      return Err(
        decl_error(
          "invalid_passkey_origin",
          location,
          "origin \{origin} is not an https origin",
          "declare the exact https origin the browser reports",
        ),
      )
  }
  if challenge_ttl_ms <= 0L {
    return Err(
      decl_error(
        "invalid_passkey_ttl",
        location,
        "challenge ttl \{challenge_ttl_ms} ms is not positive",
        "declare a positive challenge ttl",
      ),
    )
  }
  Ok({
    rp_id,
    origin,
    manager,
    state_store,
    challenge_ttl_ms,
    find_credential,
    save_credential,
    session_for,
    random,
  })
}

///|
fn passkey_failed() -> @backend.HandlerResponse {
  @backend.declared_error_response(400, obj([("error", str("passkey_failed"))]))
}

///|
fn challenge_schema() -> @validation.Schema {
  match @validation.object_schema([("challenge", string_schema_unbounded())]) {
    Ok(schema) => schema
    Err(error) => abort("challenge schema rejected: \{error.message()}")
  }
}

///|
async fn PasskeyFlow::issue_challenge(
  self : PasskeyFlow,
  kind : String,
  user_id : String,
  now_ms : Int64,
) -> Result[String, @stores.StoreError] {
  let challenge = @backend.base64url_encode((self.random)(32))
  match
    self.state_store.put(
      "passkey:" + challenge,
      obj([("kind", str(kind)), ("user_id", str(user_id))]),
      self.challenge_ttl_ms,
      now_ms,
    ) {
    Err(error) => Err(error)
    Ok(_) => Ok(challenge)
  }
}

///|
/// Takes the challenge before any verification (A-20) and checks
/// the client data against it: type, challenge, and origin.
async fn PasskeyFlow::take_challenge(
  self : PasskeyFlow,
  client_data_json : Bytes,
  expected_type : String,
  now_ms : Int64,
) -> (String, Bytes)? {
  let text = @utf8.decode(client_data_json) catch { _ => return None }
  let parsed = @json.parse(text) catch { _ => return None }
  let kind = json_string(@validation.json_field(parsed, "type"))
  let challenge = json_string(@validation.json_field(parsed, "challenge"))
  let origin = json_string(@validation.json_field(parsed, "origin"))
  let challenge = match (kind, challenge, origin) {
    (Some(kind), Some(challenge), Some(origin)) if kind == expected_type &&
      origin == self.origin => challenge
    _ => return None
  }
  let stored = match self.state_store.take("passkey:" + challenge, now_ms) {
    Ok(Some(stored)) => stored
    _ => return None
  }
  let expected_kind = if expected_type == "webauthn.create" {
    "register"
  } else {
    "authenticate"
  }
  if json_string(@validation.json_field(stored, "kind")) != Some(expected_kind) {
    return None
  }
  let user_id = json_string(@validation.json_field(stored, "user_id")).unwrap_or(
    "",
  )
  Some((user_id, @backend.sha256(client_data_json)))
}

///|
async fn PasskeyFlow::check_authenticator_data(
  self : PasskeyFlow,
  auth_data : Bytes,
) -> AuthenticatorData? {
  guard parse_authenticator_data(auth_data) is Some(parsed) else { return None }
  let expected_hash = @backend.sha256(@utf8.encode(self.rp_id))
  if !@backend.constant_time_equal(parsed.rp_id_hash, expected_hash) {
    return None
  }
  // User presence (bit 0) is required; user verification (bit 2)
  // is the application's policy through the credential seam.
  if (parsed.flags & 0x01) == 0 {
    return None
  }
  Some(parsed)
}
