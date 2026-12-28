///|
/// The frontend registry (SPEC F-02): pages, layouts, islands, error
/// pages, and site configuration validated as one declaration.
/// Routing specificity is the core rule; pages with the same shape
/// collide, and a GET or HEAD endpoint pattern with a page's shape
/// is a declaration error when the endpoint declarations are
/// supplied for the check.
pub struct Frontend {
  pages : Array[PageDecl]
  layouts : Array[LayoutDecl]
  islands : IslandSet
  error_pages : Array[ErrorPageDecl]
  site : @core.SiteOrigin?
  site_head : HeadDecl
  lang : String
  csp : CspDecl
  nonce_source : (() -> String raise)?
  cache : (&PageCacheBackend)?
}

///|
pub fn frontend(
  pages~ : Array[PageDecl],
  layouts~ : Array[LayoutDecl] = [],
  islands~ : Array[IslandDecl] = [],
  error_pages~ : Array[ErrorPageDecl] = [],
  site~ : @core.SiteOrigin? = None,
  site_head~ : HeadDecl? = None,
  lang~ : String = "en",
  csp~ : CspDecl? = None,
  nonce_source~ : (() -> String raise)? = None,
  cache~ : (&PageCacheBackend)? = None,
  endpoint_declarations~ : @json.Json? = None,
) -> Result[Frontend, @validation.DeclarationError] {
  match @i18n.Locale::parse(lang) {
    Ok(_) => ()
    Err(error) => return Err(error)
  }
  let island_set = match island_set(islands) {
    Ok(set) => set
    Err(error) => return Err(error)
  }
  let layout_ids : Array[String] = []
  for layout in layouts {
    if layout_ids.contains(layout.id) {
      return Err(
        decl_error(
          "invalid_frontend",
          "frontend",
          "layout \{layout.id} is declared twice",
          "declare each layout once",
        ),
      )
    }
    layout_ids.push(layout.id)
  }
  let shapes : Array[(String, String)] = []
  for page in pages {
    let shape = pattern_shape(page.pattern.source())
    match find_in(shapes, fn(entry) { entry.0 == shape }) {
      Some((_, other)) =>
        return Err(
          decl_error(
            "invalid_frontend",
            "frontend",
            "pages \{other} and \{page.pattern.source()} have the same shape",
            "declare one page per route shape",
          ),
        )
      None => shapes.push((shape, page.pattern.source()))
    }
    for layout in page.layouts {
      if !layout_ids.contains(layout) {
        return Err(
          decl_error(
            "invalid_frontend",
            "page \{page.pattern.source()}",
            "layout \{layout} is not declared",
            "declare the layout in the frontend registry",
          ),
        )
      }
    }
  }
  let error_statuses : Array[Int32] = []
  for error_page in error_pages {
    if error_statuses.contains(error_page.status) {
      return Err(
        decl_error(
          "invalid_frontend",
          "frontend",
          "error page \{error_page.status} is declared twice",
          "declare one error page per status",
        ),
      )
    }
    error_statuses.push(error_page.status)
    for layout in error_page.layouts {
      if !layout_ids.contains(layout) {
        return Err(
          decl_error(
            "invalid_frontend",
            "error page \{error_page.status}",
            "layout \{layout} is not declared",
            "declare the layout in the frontend registry",
          ),
        )
      }
    }
  }
  // GET/HEAD endpoint shapes collide with pages; other methods
  // coexist (F-02, FV-02). The declarations are the backend
  // introspection form, so no parallel metadata exists.
  match endpoint_declarations {
    Some(@json.Json::Array(declarations)) =>
      for declaration in declarations {
        let method = json_string(@validation.json_field(declaration, "method"))
        let path = json_string(@validation.json_field(declaration, "path"))
        match (method, path) {
          (Some(method), Some(path)) =>
            if method == "GET" || method == "HEAD" {
              let shape = pattern_shape(path)
              match find_in(shapes, fn(entry) { entry.0 == shape }) {
                Some((_, page_path)) =>
                  return Err(
                    decl_error(
                      "invalid_frontend",
                      "frontend",
                      "endpoint \{method} \{path} has the same shape as page \{page_path}",
                      "move the endpoint or the page; GET and HEAD cannot share a shape",
                    ),
                  )
                None => ()
              }
            }
          _ =>
            return Err(
              decl_error(
                "invalid_frontend",
                "frontend",
                "an endpoint declaration lacks a method or path",
                "pass backend declaration introspection",
              ),
            )
        }
      }
    Some(_) =>
      return Err(
        decl_error(
          "invalid_frontend",
          "frontend",
          "endpoint declarations are not an array",
          "pass backend declaration introspection",
        ),
      )
    None => ()
  }
  Ok({
    pages: pages.copy(),
    layouts: layouts.copy(),
    islands: island_set,
    error_pages: error_pages.copy(),
    site,
    site_head: site_head.unwrap_or(must_head()),
    lang,
    csp: csp.unwrap_or(default_csp()),
    nonce_source,
    cache,
  })
}

///|
pub fn Frontend::pages(self : Frontend) -> Array[PageDecl] {
  self.pages.copy()
}

///|
pub fn Frontend::site(self : Frontend) -> @core.SiteOrigin? {
  self.site
}

///|
pub fn Frontend::has_cache_pages(self : Frontend) -> Bool {
  self.pages.any(fn(page) { page.has_cache() })
}

///|
/// The same frontend with a site origin distributed into it. The
/// runtime uses this so one site declaration reaches every part
/// (R-04); a frontend already carrying a different site is refused
/// by the runtime before this is called.
pub fn Frontend::with_site(
  self : Frontend,
  site : @core.SiteOrigin,
) -> Frontend {
  {
    pages: self.pages,
    layouts: self.layouts,
    islands: self.islands,
    error_pages: self.error_pages,
    site: Some(site),
    site_head: self.site_head,
    lang: self.lang,
    csp: self.csp,
    nonce_source: self.nonce_source,
    cache: self.cache,
  }
}

///|
/// The same frontend with the page cache backend the runtime
/// adapted from the declared store (R-05).
pub fn Frontend::with_cache(
  self : Frontend,
  cache : &PageCacheBackend,
) -> Frontend {
  {
    pages: self.pages,
    layouts: self.layouts,
    islands: self.islands,
    error_pages: self.error_pages,
    site: self.site,
    site_head: self.site_head,
    lang: self.lang,
    csp: self.csp,
    nonce_source: self.nonce_source,
    cache: Some(cache),
  }
}

///|
fn Frontend::layout(self : Frontend, id : String) -> LayoutDecl {
  find_in(self.layouts, fn(layout) { layout.id == id }).unwrap()
}

///|
fn Frontend::error_page(
  self : Frontend,
  status : Int32,
) -> ErrorPageDecl? {
  find_in(self.error_pages, fn(page) { page.status == status })
}
