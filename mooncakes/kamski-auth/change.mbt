/// Password change (A-16, A-18). Session and CSRF are required by
/// capability declaration, the current-password seam names the
/// stored hash that must still be there, and the epoch increment
/// ends every other session.

///|
/// The seam's answer: None is a mismatch; Some(None) is a match
/// with no credential row yet, so the first change materializes
/// it; Some(Some(hash)) names the hash verified a moment ago.
pub(all) enum CurrentPasswordCheck {
  CurrentMismatch
  CurrentMatch(String?)
}

///|
pub fn password_change_endpoint(
  manager~ : SessionManager,
  store~ : &@stores.PasswordChangeStore,
  hasher~ : PasswordHasher,
  password_schema~ : @validation.Schema,
  verify_current~ : async (@json.Json, String) -> CurrentPasswordCheck,
  rate_limits~ : Array[@backend.RateLimitDecl],
  path~ : String = "/password/change",
  origin_scheme~ : String = "https",
  on_changed~ : (async (@json.Json, Int64) -> @json.Json?)? = None,
) -> Result[@backend.Endpoint, @validation.DeclarationError] {
  match require_rate_limits(rate_limits, "password change endpoint") {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  match
    check_password_store(
      store.scope(),
      store.atomicity(),
      "password change endpoint",
    ) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let body_schema = match
    @validation.object_schema([
      ("current_password", string_schema_unbounded()),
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
    auth=@backend.AuthDecl::Requirements(
      logout_requirements(manager, origin_scheme~),
    ),
    errors=[@backend.declared_error(400, error_schema())],
    rate_limits~,
    key_input_redact=["current_password", "password"],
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
      let current = json_string(
        @validation.json_field(context.body, "current_password"),
      ).unwrap_or("")
      let password = json_string(
        @validation.json_field(context.body, "password"),
      ).unwrap_or("")
      let checked = verify_current(data, current) catch {
        error => return @backend.fail_handler("\{error}")
      }
      let expected = match checked {
        CurrentMismatch =>
          return @backend.declared_error_response(
            400,
            obj([("error", str("invalid_current_password"))]),
          )
        CurrentMatch(expected) => expected
      }
      let fresh = match hasher.hash(password) {
        Ok(fresh) => fresh
        Err(failure) => return @backend.fail_handler(failure.message())
      }
      let outcome = match
        store.change(user_id, expected, fresh, context.now_ms) {
        Err(error) => return @backend.fail_handler(error.message())
        Ok(outcome) => outcome
      }
      let epoch = match outcome {
        @stores.ChangeOutcome::CredentialChanged =>
          return @backend.declared_error_response(
            400,
            obj([("error", str("invalid_current_password"))]),
          )
        @stores.ChangeOutcome::Changed(epoch) => epoch
      }
      // The current session survives only when on_changed moves it
      // to the new epoch; otherwise it is destroyed here rather
      // than left to die on its next read (A-16).
      let session_id = json_string(@validation.json_field(session, "id")).unwrap_or(
        "",
      )
      let moved = match on_changed {
        Some(hook) => {
          let next = hook(data, epoch) catch {
            error => return @backend.fail_handler("\{error}")
          }
          match next {
            Some(new_data) => {
              let stamped = merge_object(new_data, [
                ("epoch", @json.Json::number(epoch.to_double())),
              ])
              match manager.update(session_id, stamped, context.now_ms) {
                Err(error) => return @backend.fail_handler(error.message())
                Ok(updated) => updated
              }
            }
            None => false
          }
        }
        None => false
      }
      if moved {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      } else {
        match manager.destroy_by_id(session_id) {
          Err(error) => @backend.fail_handler(error.message())
          Ok(cookies) =>
            @backend.json_response(obj([("ok", @json.Json::boolean(true))])).with_cookies(
              cookies,
            )
        }
      }
    },
  )
}

///|
/// The epoch check a session manager declares so a password change
/// or reset elsewhere ends this session on its next read (A-16).
/// The credential lookup is the application's seam; its failure is
/// an error, never a pass.
pub fn credential_epoch_check(
  current_epoch~ : async (String) -> Result[Int64?, String],
) -> async (@json.Json) -> Result[Bool, String] {
  async fn(data) {
    let user_id = json_string(@validation.json_field(data, "user_id"))
    let epoch = json_number(@validation.json_field(data, "epoch"))
    match (user_id, epoch) {
      (Some(user_id), Some(epoch)) =>
        match current_epoch(user_id) {
          Ok(Some(current)) => Ok(current.to_double() == epoch)
          Ok(None) => Ok(false)
          Err(message) => Err(message)
        }
      _ => Ok(true)
    }
  }
}
