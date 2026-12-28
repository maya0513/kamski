/// Session, CSRF, and role requirements (A-05, A-06, A-08). Each
/// declares its capability against the manager instance, so wiring
/// CSRF or role to another manager's session fails at declaration
/// time (C-04). Store failure resolves as 500, never as 401 (S-11).

///|
fn session_value(session : SessionInfo) -> @json.Json {
  let principal = match
    json_string(@validation.json_field(session.data, "principal")) {
    Some(value) => value
    None =>
      match json_string(@validation.json_field(session.data, "user_id")) {
        Some(value) => value
        None => session.id
      }
  }
  obj([
    ("id", str(session.id)),
    ("data", @validation.clone_json(session.data)),
    ("csrf_token", str(session.csrf_token)),
    ("principal", str(principal)),
    ("created_at_ms", @json.Json::number(session.created_at_ms.to_double())),
    ("expires_at_ms", @json.Json::number(session.expires_at_ms.to_double())),
  ])
}

///|
pub fn session_requirement(
  manager : SessionManager,
  name~ : String = "session",
  optional~ : Bool = false,
) -> @backend.RequirementRunner {
  @backend.requirement_runner(
    @core.Requirement::new(name~, provides=[
      @core.Capability::of("session", manager.instance()),
    ]),
    async fn(context) {
      match manager.read(context.request, context.now_ms) {
        Err(_) => Err(@backend.requirement_failure(500, "internal_error"))
        Ok(read) =>
          match read.session {
            Some(session) =>
              Ok(
                @backend.requirement_outcome(
                  session_value(session),
                  set_cookies=read.set_cookies,
                ),
              )
            None =>
              if optional {
                Ok(
                  @backend.requirement_outcome(
                    @json.Json::null(),
                    set_cookies=read.set_cookies,
                  ),
                )
              } else {
                Err(
                  @backend.requirement_failure(
                    401,
                    "unauthorized",
                    set_cookies=read.set_cookies,
                  ),
                )
              }
          }
      }
    },
    store_scopes=[("session", manager.store_scope())],
  )
}

///|
/// CSRF requirement (A-05, B-49): declared explicitly, token
/// compared in constant time, Origin checked against the request
/// authority by default and fail-closed (A-09).
pub fn csrf_requirement(
  manager : SessionManager,
  name~ : String = "csrf",
  header~ : String = "x-csrf-token",
  check_origin~ : Bool = true,
  origin_scheme~ : String = "https",
) -> @backend.RequirementRunner {
  @backend.requirement_runner(
    @core.Requirement::new(
      name~,
      provides=[@core.Capability::of("csrf", manager.instance())],
      requires=[
        @core.CapabilityRequirement::Specific("session", manager.instance()),
      ],
    ),
    fn(context) {
      let failure = Err(@backend.requirement_failure(403, "csrf_failed"))
      let session = match context.resolved.get_by_capability("session") {
        Some(session) => session
        None => return failure
      }
      let expected = match
        json_string(@validation.json_field(session, "csrf_token")) {
        Some(token) => token
        None => return failure
      }
      let tokens = context.request.headers.get_all(header)
      let token_ok = match tokens {
        [token] => @backend.constant_time_equal_text(token, expected)
        _ => false
      }
      if !token_ok {
        return failure
      }
      if check_origin {
        let origins = context.request.headers.get_all("origin")
        let hosts = context.request.headers.get_all("host")
        let origin_ok = match (origins, hosts) {
          ([origin], [host]) =>
            @backend.origin_matches_host(origin, host, origin_scheme)
          _ => false
        }
        if !origin_ok {
          return failure
        }
      }
      Ok(@backend.requirement_outcome(obj([("ok", @json.Json::boolean(true))])))
    },
  )
}

///|
/// Role requirement (A-06): roles are ordered; the session role
/// must reach the required position.
pub fn role_requirement(
  manager : SessionManager,
  roles~ : Array[String],
  required~ : String,
  name~ : String = "role",
  role_of~ : ((@json.Json) -> String?)? = None,
) -> Result[@backend.RequirementRunner, @validation.DeclarationError] {
  if roles.is_empty() {
    return Err(
      decl_error(
        "invalid_role", "role requirement", "no roles are declared", "declare the role order, weakest first",
      ),
    )
  }
  let seen : Array[String] = []
  for role in roles {
    if seen.contains(role) {
      return Err(
        decl_error(
          "invalid_role",
          "role requirement",
          "role \{role} is declared twice",
          "declare each role once in the order",
        ),
      )
    }
    seen.push(role)
  }
  if !roles.contains(required) {
    return Err(
      decl_error(
        "invalid_role",
        "role requirement",
        "required role \{required} is not in the declared order",
        "declare the required role in the role order",
      ),
    )
  }
  let required_index = index_of(roles, required)
  Ok(
    @backend.requirement_runner(
      @core.Requirement::new(
        name~,
        provides=[@core.Capability::of("role", manager.instance())],
        requires=[
          @core.CapabilityRequirement::Specific("session", manager.instance()),
        ],
      ),
      fn(context) {
        let failure = Err(@backend.requirement_failure(403, "forbidden"))
        let session = match context.resolved.get_by_capability("session") {
          Some(session) => session
          None => return failure
        }
        let data = @validation.json_field(session, "data").unwrap_or(
          @json.Json::null(),
        )
        let role = match role_of {
          Some(extract) => extract(data)
          None => json_string(@validation.json_field(data, "role"))
        }
        match role {
          Some(role) =>
            if roles.contains(role) && index_of(roles, role) >= required_index {
              Ok(@backend.requirement_outcome(obj([("role", str(role))])))
            } else {
              failure
            }
          None => failure
        }
      },
    ),
  )
}

///|
fn index_of(items : Array[String], wanted : String) -> Int32 {
  for i, item in items {
    if item == wanted {
      return i
    }
  }
  -1
}

///|
/// The requirement pair a hand-built logout must declare so it is
/// checked like the framework's (A-08).
pub fn logout_requirements(
  manager : SessionManager,
  origin_scheme~ : String = "https",
) -> Array[@backend.RequirementRunner] {
  [session_requirement(manager), csrf_requirement(manager, origin_scheme~)]
}

///|
/// Reads the session value a handler resolved, by capability.
pub fn resolved_session(resolved : @core.Resolved[@json.Json]) -> @json.Json? {
  resolved.get_by_capability("session")
}
