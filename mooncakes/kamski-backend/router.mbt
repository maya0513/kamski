/// The router: a declared set of endpoints plus the cross-cutting
/// declarations dispatch needs (B-18, B-34..B-38, B-50). Registration
/// checks what one endpoint cannot see alone: duplicate routes,
/// health collisions, store scope against the transport's process
/// model, and whether an ip-keyed limit has a declared IP source.

///|
#derive(Eq, Debug)
pub(all) enum ProcessModel {
  SingleProcess
  MultiProcess
}

///|
/// Where the client IP comes from, declared by the transport.
/// Forwarding headers are ignored unless named here (B-18).
pub(all) enum IpSource {
  NoIpSource
  TransportIp
  ForwardedHeader(String)
}

///|
pub(all) struct TransportDecl {
  processes : ProcessModel
  ip_source : IpSource
}

///|
pub fn transport_decl(
  processes~ : ProcessModel = SingleProcess,
  ip_source~ : IpSource = NoIpSource,
) -> TransportDecl {
  { processes, ip_source, }
}

///|
pub(all) struct HealthDecl {
  liveness_path : String?
  readiness_path : String?
  readiness : (async () -> Bool)?
}

///|
pub fn health_decl(
  liveness_path~ : String? = Some("/healthz"),
  readiness_path~ : String? = Some("/readyz"),
  readiness~ : (async () -> Bool)? = None,
) -> Result[HealthDecl, @validation.DeclarationError] {
  for path in [liveness_path, readiness_path] {
    match path {
      Some(value) =>
        if !value.has_prefix("/") ||
          value.contains("[") ||
          value.contains("?") ||
          has_control(value) {
          return Err(
            decl_error(
              "invalid_health_path",
              "health",
              "health path \{value} is not a concrete absolute path",
              "declare health at a concrete path like /healthz",
            ),
          )
        }
      None => ()
    }
  }
  match (liveness_path, readiness_path) {
    (Some(a), Some(b)) if a == b =>
      Err(
        decl_error(
          "invalid_health_path",
          "health",
          "liveness and readiness share path \{a}",
          "declare distinct health paths",
        ),
      )
    (None, None) =>
      Err(
        decl_error(
          "invalid_health_path", "health", "no health path is declared", "declare a liveness or readiness path, or drop the health declaration",
        ),
      )
    _ => Ok({ liveness_path, readiness_path, readiness, })
  }
}

///|
pub(all) struct DispatchEvent {
  method : String
  path : String
  status : Int32
  request_id : String?
  endpoint : String?
  now_ms : Int64
}

///|
pub(all) struct ErrorReport {
  kind : String
  message : String
  method : String
  path : String
  status : Int32
}

///|
pub(all) enum RequestIdPolicy {
  GenerateRequestId
  HeaderRequestId(String)
  NoRequestId
}

///|
pub(all) struct DispatchContext {
  now_ms : Int64
  client_ip : String?
  request_id : String?
  env : Array[(String, String)]
}

///|
pub fn dispatch_context(
  now_ms~ : Int64,
  client_ip~ : String? = None,
  request_id~ : String? = None,
  env~ : Array[(String, String)] = [],
) -> DispatchContext {
  { now_ms, client_ip, request_id, env: env.copy(), }
}

///|
pub struct Router {
  endpoints : Array[Endpoint]
  transport : TransportDecl
  health : HealthDecl?
  site : @core.SiteOrigin?
  site_override_env : String?
  on_dispatch : ((DispatchEvent) -> Unit raise)?
  on_error : ((ErrorReport) -> Unit raise)?
  request_id_policy : RequestIdPolicy
}

///|
pub fn Router::new(
  endpoints : Array[Endpoint],
  transport~ : TransportDecl = transport_decl(),
  health~ : HealthDecl? = None,
  site~ : @core.SiteOrigin? = None,
  site_override_env~ : String? = None,
  on_dispatch~ : ((DispatchEvent) -> Unit raise)? = None,
  on_error~ : ((ErrorReport) -> Unit raise)? = None,
  request_id_policy~ : RequestIdPolicy = GenerateRequestId,
) -> Result[Router, @validation.DeclarationError] {
  run_decl(() => {
    router_checked(
      endpoints, transport, health, site, site_override_env, on_dispatch, on_error,
      request_id_policy,
    )
  })
}

///|
fn router_checked(
  endpoints : Array[Endpoint],
  transport : TransportDecl,
  health : HealthDecl?,
  site : @core.SiteOrigin?,
  site_override_env : String?,
  on_dispatch : ((DispatchEvent) -> Unit raise)?,
  on_error : ((ErrorReport) -> Unit raise)?,
  request_id_policy : RequestIdPolicy,
) -> Router raise DeclarationRaised {
  for i, endpoint in endpoints {
    for j, other in endpoints {
      if i < j &&
        endpoint.method == other.method &&
        endpoint.pattern.source() == other.pattern.source() {
        fail_decl(
          "duplicate_endpoint",
          "router",
          "endpoint \{endpoint.method.to_string()} \{endpoint.pattern.source()} is registered twice",
          "register each method and path once",
        )
      }
    }
  }
  match health {
    Some(declared) =>
      for path in [declared.liveness_path, declared.readiness_path] {
        match path {
          Some(health_path) =>
            for endpoint in endpoints {
              if endpoint.pattern.match_path(health_path) is Some(_) {
                fail_decl(
                  "health_collision",
                  "router",
                  "health path \{health_path} collides with endpoint \{endpoint.method.to_string()} \{endpoint.pattern.source()}",
                  "move the health path or the endpoint",
                )
              }
            }
          None => ()
        }
      }
    None => ()
  }
  match request_id_policy {
    HeaderRequestId(name) =>
      if !is_token(name.to_lower()) {
        fail_decl(
          "invalid_request_id",
          "router",
          "request id header \{name} is not a header name",
          "declare the header that carries the request id",
        )
      }
    _ => ()
  }
  match site_override_env {
    Some(name) =>
      if name.is_empty() || has_control(name) || name.contains("=") {
        fail_decl(
          "invalid_site_override",
          "router",
          "site override env name \{name} is not an environment variable name",
          "declare the env var that may override the site origin",
        )
      }
    None => ()
  }
  // Transport scope and IP source checks (B-19, B-50).
  for endpoint in endpoints {
    let location = endpoint_location(endpoint.method, endpoint.pattern.source())
    if transport.processes == MultiProcess {
      for limit in endpoint.rate_limits {
        if limit.store.scope() == @stores.Scope::Process {
          fail_decl(
            "scope_too_narrow", location, "the rate limit store scope is process but the transport is multi-process",
            "use a host or shared scope rate limit store",
          )
        }
      }
      match endpoint.idempotency {
        Some(declared) =>
          if declared.store.scope() == @stores.Scope::Process {
            fail_decl(
              "scope_too_narrow", location, "the idempotency store scope is process but the transport is multi-process",
              "use a host or shared scope idempotency store",
            )
          }
        None => ()
      }
      match endpoint.auth {
        Requirements(runners) =>
          for runner in runners {
            for (name, scope) in runner.store_scopes {
              if scope == @stores.Scope::Process {
                fail_decl(
                  "scope_too_narrow",
                  location,
                  "requirement \{runner.declaration.name} depends on a process scope \{name} store but the transport is multi-process",
                  "use a host or shared scope \{name} store",
                )
              }
            }
          }
        Public => ()
      }
    }
    for limit in endpoint.rate_limits {
      match limit.key {
        IpKey(RejectMissingIp) =>
          match transport.ip_source {
            NoIpSource =>
              fail_decl(
                "missing_ip_source", location, "a rate limit rejects unknown client IPs but the transport declares no IP source",
                "declare the transport IP source or share the bucket",
              )
            _ => ()
          }
        _ => ()
      }
    }
  }
  {
    endpoints: endpoints.copy(),
    transport,
    health,
    site,
    site_override_env,
    on_dispatch,
    on_error,
    request_id_policy,
  }
}

///|
pub fn Router::endpoints(self : Router) -> Array[Endpoint] {
  self.endpoints.copy()
}

///|
/// The site origin for one dispatch: the declared override env var
/// when set, otherwise the declared site, never the Host header
/// (B-34).
pub fn Router::site_origin(
  self : Router,
  env : Array[(String, String)],
) -> Result[@core.SiteOrigin?, @validation.DeclarationError] {
  let override = match self.site_override_env {
    Some(name) =>
      match find_in(env, fn(entry) { entry.0 == name }) {
        Some((_, value)) => Some(value)
        None => None
      }
    None => None
  }
  @core.resolve_site_origin(self.site, override)
}
