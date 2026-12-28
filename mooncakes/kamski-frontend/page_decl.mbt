///|
/// One concrete static path enumeration entry: param values by name,
/// a rest param as its segment array.
pub(all) struct StaticPath {
  params : Array[(String, @core.ParamValue)]
}

///|
pub fn static_path(
  params : Array[(String, @core.ParamValue)],
) -> StaticPath {
  { params: params.copy(), }
}

///|
pub struct PageDecl {
  pattern : @core.RoutePattern
  render_mode : RenderMode
  navigation : NavigationMode
  load : (PageLoadContext) -> LoadResult raise
  render : (PageContext) -> Result[Html, String] raise
  props_schema : @validation.Schema?
  head : HeadDecl
  layouts : Array[String]
  cache : PageCacheDecl?
  sitemap : SitemapDecl?
  static_paths : Array[StaticPath]?
  client_script : String?
}

///|
pub fn PageDecl::path(self : PageDecl) -> String {
  self.pattern.source()
}

///|
pub fn PageDecl::render_mode(self : PageDecl) -> RenderMode {
  self.render_mode
}

///|
pub fn PageDecl::navigation(self : PageDecl) -> NavigationMode {
  self.navigation
}

///|
pub fn PageDecl::has_cache(self : PageDecl) -> Bool {
  self.cache is Some(_)
}

///|
fn page_error(
  path : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  decl_error("invalid_page", "page \{path}", cause, fix)
}

///|
/// Declares a page, checking the render/navigation combination
/// table and every inert declaration (F-01, FV-01).
pub fn page_decl(
  path~ : String,
  render_mode~ : RenderMode,
  navigation~ : NavigationMode = DocumentNavigation,
  load~ : (PageLoadContext) -> LoadResult raise,
  render~ : (PageContext) -> Result[Html, String] raise,
  props_schema~ : @validation.Schema? = None,
  head~ : HeadDecl? = None,
  layouts~ : Array[String] = [],
  cache~ : PageCacheDecl? = None,
  sitemap~ : SitemapDecl? = None,
  static_paths~ : Array[StaticPath]? = None,
  client_script~ : String? = None,
) -> Result[PageDecl, @validation.DeclarationError] {
  let pattern = match @core.RoutePattern::parse(path) {
    Ok(pattern) => pattern
    Err(error) => return Err(error)
  }
  let combination_ok = match (render_mode, navigation) {
    (StaticRender, DocumentNavigation) => true
    (StaticRender, SwapNavigation) => true
    (ServerRender, DocumentNavigation) => true
    (ServerRender, SwapNavigation) => true
    (ClientRender, DocumentNavigation) => true
    (ClientRender, SpaNavigation) => true
    _ => false
  }
  if !combination_ok {
    return Err(
      page_error(
        path,
        "this render and navigation combination is not declarable: static and server pages navigate by document or swap, client pages by document or spa",
        "change the render mode or the navigation mode",
      ),
    )
  }
  match render_mode {
    StaticRender => {
      if cache is Some(_) {
        return Err(
          page_error(
            path,
            "a page cache on a static page is inert: static pages are generated, not cached",
            "remove the cache declaration or make the page server-rendered",
          ),
        )
      }
      if client_script is Some(_) {
        return Err(
          page_error(
            path,
            "a client script on a static page is inert",
            "remove client_script or make the page client-rendered",
          ),
        )
      }
      let has_params = !pattern.param_names().is_empty()
      if has_params && static_paths is None {
        return Err(
          page_error(
            path,
            "a parameterized static page needs static_paths to enumerate",
            "declare static_paths with every concrete param set",
          ),
        )
      }
      if !has_params && static_paths is Some(_) {
        return Err(
          page_error(
            path,
            "static_paths on a parameterless static page is inert",
            "remove static_paths",
          ),
        )
      }
    }
    ServerRender => {
      if static_paths is Some(_) {
        return Err(
          page_error(
            path,
            "static_paths belongs to static pages only",
            "remove static_paths or make the page static",
          ),
        )
      }
      if client_script is Some(_) {
        return Err(
          page_error(
            path,
            "a client script on a server page is inert; islands carry their own assets",
            "remove client_script or make the page client-rendered",
          ),
        )
      }
    }
    ClientRender => {
      if cache is Some(_) {
        return Err(
          page_error(
            path,
            "a page cache belongs to server pages only",
            "remove the cache declaration",
          ),
        )
      }
      if static_paths is Some(_) {
        return Err(
          page_error(
            path,
            "static_paths belongs to static pages only",
            "remove static_paths",
          ),
        )
      }
      match client_script {
        None =>
          return Err(
            page_error(
              path,
              "a client page needs its client script; the server renders only the shell and initial props",
              "declare client_script as the script path",
            ),
          )
        Some(script) =>
          if !script.has_prefix("/") || script.has_prefix("//") ||
            script.any(fn(c) { c.is_control() || c == ' ' }) {
            return Err(
              page_error(
                path,
                "client script \{script} is not an absolute path",
                "declare the client script as an absolute path",
              ),
            )
          }
      }
    }
  }
  let seen_layouts : Array[String] = []
  for layout in layouts {
    if seen_layouts.contains(layout) {
      return Err(
        page_error(
          path,
          "layout \{layout} is declared twice",
          "declare each layout once, outer to inner",
        ),
      )
    }
    seen_layouts.push(layout)
  }
  // Cache tag placeholders must name pattern params.
  match cache {
    Some(cache_decl) => {
      let known = pattern.param_names()
      for template in cache_decl.tag_templates {
        let chars = template.to_array()
        let mut i = 0
        while i < chars.length() {
          if chars[i] == '{' {
            let mut j = i + 1
            while chars[j] != '}' {
              j += 1
            }
            let name = String::from_array(chars[i + 1:j])
            if !known.contains(name) {
              return Err(
                page_error(
                  path,
                  "cache tag template \{template} names param \{name}, which the pattern does not declare",
                  "use a placeholder from the page pattern",
                ),
              )
            }
            i = j + 1
          } else {
            i += 1
          }
        }
      }
    }
    None => ()
  }
  let head = match head {
    Some(head) => head
    None => must_head()
  }
  Ok({
    pattern,
    render_mode,
    navigation,
    load,
    render,
    props_schema,
    head,
    layouts: layouts.copy(),
    cache,
    sitemap,
    static_paths,
    client_script,
  })
}

///|
fn must_head() -> HeadDecl {
  match head_decl() {
    Ok(head) => head
    Err(error) => abort(error.message())
  }
}

///|
/// A layout: an id (its navigation scope name), a head layer, and a
/// wrapper around page content (F-04).
pub struct LayoutDecl {
  id : String
  head : HeadDecl
  wrap : (Html) -> Html
}

///|
pub fn layout_decl(
  id~ : String,
  wrap~ : (Html) -> Html,
  head~ : HeadDecl? = None,
) -> Result[LayoutDecl, @validation.DeclarationError] {
  if !is_slug(id) {
    return Err(
      decl_error(
        "invalid_layout",
        "layout \{id}",
        "layout id \{id} is not a slug",
        "name the layout with lowercase words joined by hyphens",
      ),
    )
  }
  Ok({
    id,
    head: head.unwrap_or(must_head()),
    wrap,
  })
}

///|
/// An error page for 404 or 500. Static or server only: an error
/// page must render when the client runtime may not exist (F-01).
pub struct ErrorPageDecl {
  status : Int32
  render_mode : RenderMode
  head : HeadDecl
  layouts : Array[String]
  render : (PageContext) -> Result[Html, String] raise
}

///|
pub fn error_page_decl(
  status~ : Int32,
  render_mode~ : RenderMode = ServerRender,
  render~ : (PageContext) -> Result[Html, String] raise,
  head~ : HeadDecl? = None,
  layouts~ : Array[String] = [],
) -> Result[ErrorPageDecl, @validation.DeclarationError] {
  if status != 404 && status != 500 {
    return Err(
      decl_error(
        "invalid_error_page",
        "error page \{status}",
        "error pages are declared for 404 and 500 only",
        "declare a 404 or 500 error page",
      ),
    )
  }
  if render_mode == ClientRender {
    return Err(
      decl_error(
        "invalid_error_page",
        "error page \{status}",
        "an error page cannot be client-rendered",
        "make the error page static or server-rendered",
      ),
    )
  }
  Ok({
    status,
    render_mode,
    head: head.unwrap_or(must_head()),
    layouts: layouts.copy(),
    render,
  })
}

///|
/// The shape of a route pattern for collision checks: static
/// segments by value, params and rest by position only. Two pages
/// with the same shape collide whatever their param names (F-02).
fn pattern_shape(source : String) -> String {
  split_char(source, '/')
    .map(fn(segment) {
      if segment.has_prefix("[...") {
        "[...]"
      } else if segment.has_prefix("[") {
        "[]"
      } else {
        segment
      }
    })
    .join("/")
}
