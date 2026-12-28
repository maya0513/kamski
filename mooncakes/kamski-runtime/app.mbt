///|
/// The integrated App (SPEC R-01..R-04, R-06). One App owns the
/// dispatch order — health, endpoints, static files, middleware,
/// pages — so callers never assemble it themselves. The builder is
/// the one place cross-cutting declarations meet, and it checks
/// their collisions: GET/HEAD endpoint shapes against pages, health
/// paths against page patterns, cache-declared pages against the
/// page-cache store, and one site origin reaching every part.
pub type Middleware = async (
  @core.Request,
  async () -> @core.Response,
) -> @core.Response raise

///|
pub struct App {
  router : @backend.Router?
  front : @frontend.Frontend?
  static_files : @frontend.StaticResolver?
  middlewares : Array[Middleware]
  health : @backend.HealthDecl?
  site : @core.SiteOrigin?
  cache_adapter : PageCacheAdapter?
}

///|
pub struct AppBuilder {
  router : @ref.Ref[@backend.Router?]
  front : @ref.Ref[@frontend.Frontend?]
  static_files : @ref.Ref[@frontend.StaticResolver?]
  middlewares : @ref.Ref[Array[Middleware]]
  health : @ref.Ref[@backend.HealthDecl?]
  site : @ref.Ref[@core.SiteOrigin?]
  cache_store : @ref.Ref[(&@stores.PageCacheStore)?]
  expected_cache_scope : @ref.Ref[@stores.Scope?]
}

///|
pub fn app_builder() -> AppBuilder {
  {
    router: @ref.Ref(None),
    front: @ref.Ref(None),
    static_files: @ref.Ref(None),
    middlewares: @ref.Ref([]),
    health: @ref.Ref(None),
    site: @ref.Ref(None),
    cache_store: @ref.Ref(None),
    expected_cache_scope: @ref.Ref(None),
  }
}

///|
fn duplicate_error(what : String) -> @validation.DeclarationError {
  decl_error(
    "duplicate_declaration",
    "app builder",
    "\{what} is declared twice",
    "declare \{what} once",
  )
}

///|
pub fn AppBuilder::router(
  self : AppBuilder,
  router : @backend.Router,
) -> Result[Unit, @validation.DeclarationError] {
  if self.router.val is Some(_) {
    return Err(duplicate_error("the backend router"))
  }
  self.router.val = Some(router)
  Ok(())
}

///|
pub fn AppBuilder::frontend(
  self : AppBuilder,
  front : @frontend.Frontend,
) -> Result[Unit, @validation.DeclarationError] {
  if self.front.val is Some(_) {
    return Err(duplicate_error("the frontend"))
  }
  self.front.val = Some(front)
  Ok(())
}

///|
pub fn AppBuilder::static_files(
  self : AppBuilder,
  resolver : @frontend.StaticResolver,
) -> Result[Unit, @validation.DeclarationError] {
  if self.static_files.val is Some(_) {
    return Err(duplicate_error("the static file resolver"))
  }
  self.static_files.val = Some(resolver)
  Ok(())
}

///|
pub fn AppBuilder::middleware(
  self : AppBuilder,
  middleware : Middleware,
) -> Unit {
  self.middlewares.val.push(middleware)
}

///|
pub fn AppBuilder::health(
  self : AppBuilder,
  health : @backend.HealthDecl,
) -> Result[Unit, @validation.DeclarationError] {
  if self.health.val is Some(_) {
    return Err(duplicate_error("health"))
  }
  self.health.val = Some(health)
  Ok(())
}

///|
pub fn AppBuilder::site(
  self : AppBuilder,
  site : @core.SiteOrigin,
) -> Result[Unit, @validation.DeclarationError] {
  if self.site.val is Some(_) {
    return Err(duplicate_error("the site origin"))
  }
  self.site.val = Some(site)
  Ok(())
}

///|
/// Declares the page-cache store, optionally with the scope the
/// deployment expects; a store declaring another scope is refused
/// at build time (R-05).
pub fn AppBuilder::page_cache(
  self : AppBuilder,
  store : &@stores.PageCacheStore,
  expected_scope~ : @stores.Scope? = None,
) -> Result[Unit, @validation.DeclarationError] {
  if self.cache_store.val is Some(_) {
    return Err(duplicate_error("the page cache store"))
  }
  self.cache_store.val = Some(store)
  self.expected_cache_scope.val = expected_scope
  Ok(())
}

///|
/// Builds the App, checking every cross-cutting collision (R-03).
/// Health declared directly on the router is not exposed by backend
/// introspection, so the health/page check covers health declared
/// here; that seam limit is stated rather than papered over.
pub fn AppBuilder::build(
  self : AppBuilder,
) -> Result[App, @validation.DeclarationError] {
  let router = self.router.val
  let mut front = self.front.val
  let site = self.site.val
  // Site distribution: one declaration reaches backend, frontend,
  // and i18n. A part already carrying a different site, or a router
  // the site cannot reach, is a declaration error.
  match site {
    Some(site) => {
      match router {
        Some(router) =>
          match router.site_origin([]) {
            Ok(Some(router_site)) =>
              if router_site.to_string() != site.to_string() {
                return Err(
                  decl_error(
                    "site_mismatch",
                    "app builder",
                    "the router declares site \{router_site.to_string()} but the app declares \{site.to_string()}",
                    "declare one site origin for the whole app",
                  ),
                )
              }
            Ok(None) =>
              return Err(
                decl_error(
                  "site_mismatch",
                  "app builder",
                  "the app site \{site.to_string()} does not reach the backend router, which declares no site",
                  "declare the same site on the router so absolute URLs agree",
                ),
              )
            Err(error) => return Err(error)
          }
        None => ()
      }
      match front {
        Some(declared) =>
          match declared.site() {
            Some(frontend_site) =>
              if frontend_site.to_string() != site.to_string() {
                return Err(
                  decl_error(
                    "site_mismatch",
                    "app builder",
                    "the prebuilt frontend declares site \{frontend_site.to_string()} but the app declares \{site.to_string()}",
                    "rebuild the frontend with the app site, or drop one declaration",
                  ),
                )
              }
            None => front = Some(declared.with_site(site))
          }
        None => ()
      }
    }
    None => ()
  }
  // Page cache pairing: cache-declared pages and the store come
  // together or not at all.
  let has_cache_pages = match front {
    Some(declared) => declared.has_cache_pages()
    None => false
  }
  let mut cache_adapter : PageCacheAdapter? = None
  match (has_cache_pages, self.cache_store.val) {
    (true, None) =>
      return Err(
        decl_error(
          "page_cache_unpaired",
          "app builder",
          "cache-declared pages have no page-cache store",
          "declare the page-cache store, or remove the page cache declarations",
        ),
      )
    (false, Some(_)) =>
      return Err(
        decl_error(
          "page_cache_unpaired",
          "app builder",
          "a page-cache store is declared but no page declares a cache",
          "declare a page cache, or remove the store",
        ),
      )
    (true, Some(store)) => {
      match self.expected_cache_scope.val {
        Some(expected) =>
          if store.scope() != expected {
            return Err(
              decl_error(
                "page_cache_scope",
                "app builder",
                "the page-cache store declares scope \{store.scope().to_string()} but the app expects \{expected.to_string()}",
                "supply a store with the expected scope",
              ),
            )
          }
        None => ()
      }
      let adapter = page_cache_adapter(store)
      cache_adapter = Some(adapter)
      front = front.map(fn(declared) { declared.with_cache(adapter) })
    }
    (false, None) => ()
  }
  // Health paths against page patterns.
  match (self.health.val, front) {
    (Some(health), Some(declared)) => {
      for health_path in [health.liveness_path, health.readiness_path] {
        match health_path {
          Some(path) =>
            for page in declared.pages() {
              let pattern = match @core.RoutePattern::parse(page.path()) {
                Ok(pattern) => pattern
                Err(error) => return Err(error)
              }
              if pattern.match_path(path) is Some(_) {
                return Err(
                  decl_error(
                    "health_collision",
                    "app builder",
                    "health path \{path} is matched by page \{page.path()}",
                    "move the health path or the page",
                  ),
                )
              }
            }
          None => ()
        }
      }
    }
    _ => ()
  }
  // GET/HEAD endpoint shapes against page shapes, read back through
  // declaration introspection (B-53).
  match (router, front) {
    (Some(router), Some(declared)) => {
      let page_shapes = declared.pages().map(fn(page) {
        (pattern_shape(page.path()), page.path())
      })
      match router.declarations() {
        @json.Json::Array(declarations) =>
          for declaration in declarations {
            let method = json_string(
              @validation.json_field(declaration, "method"),
            ).unwrap_or("")
            let path = json_string(
              @validation.json_field(declaration, "path"),
            ).unwrap_or("")
            if method == "GET" || method == "HEAD" {
              let shape = pattern_shape(path)
              match find_in(page_shapes, fn(entry) { entry.0 == shape }) {
                Some((_, page_path)) =>
                  return Err(
                    decl_error(
                      "route_collision",
                      "app builder",
                      "endpoint \{method} \{path} has the same shape as page \{page_path}",
                      "move the endpoint or the page; GET and HEAD cannot share a shape",
                    ),
                  )
                None => ()
              }
            }
          }
        _ => ()
      }
    }
    _ => ()
  }
  Ok({
    router,
    front,
    static_files: self.static_files.val,
    middlewares: self.middlewares.val.copy(),
    health: self.health.val,
    site,
    cache_adapter,
  })
}

///|
pub fn App::site(self : App) -> @core.SiteOrigin? {
  self.site
}

///|
/// Bumps a page-cache tag through the adapter (R-05). An app
/// without a page cache refuses, rather than pretending.
pub async fn App::bump_cache_tag(
  self : App,
  tag : String,
) -> Result[Unit, String] {
  match self.cache_adapter {
    Some(adapter) => @frontend.PageCacheBackend::bump(adapter, tag)
    None => Err("this app declares no page cache")
  }
}

///|
pub fn App::cache_failures(self : App) -> Array[String] {
  match self.cache_adapter {
    Some(adapter) => adapter.failures()
    None => []
  }
}
