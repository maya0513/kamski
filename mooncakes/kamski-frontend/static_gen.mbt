///|
/// Static generation and sitemap collection (SPEC F-03, F-14). The
/// core renders documents and collects entries; writing files is the
/// caller's. Generated documents carry no CSP nonce. Static error
/// pages generate but never enter the sitemap.
pub(all) struct StaticDocument {
  path : String
  html : String
  status : Int32
}

///|
fn concrete_path(
  page : PageDecl,
  entry : StaticPath,
) -> Result[String, @validation.DeclarationError] {
  let source = page.pattern.source()
  let segments = split_char(source, '/')
  let out : Array[String] = []
  let used : Array[String] = []
  for segment in segments {
    if segment.is_empty() {
      continue
    }
    if segment.has_prefix("[...") && segment.has_suffix("]") {
      let name = segment[4:segment.length() - 1].to_owned()
      used.push(name)
      match find_in(entry.params, fn(param) { param.0 == name }) {
        Some((_, @core.ParamValue::Rest(values))) => {
          for value in values {
            match check_static_segment(page, name, value) {
              Ok(encoded) => out.push(encoded)
              Err(error) => return Err(error)
            }
          }
        }
        _ =>
          return Err(
            page_error(
              source,
              "static_paths entry does not supply rest param \{name} as a segment array",
              "supply \{name} as a rest value",
            ),
          )
      }
    } else if segment.has_prefix("[") && segment.has_suffix("]") {
      let name = segment[1:segment.length() - 1].to_owned()
      used.push(name)
      match find_in(entry.params, fn(param) { param.0 == name }) {
        Some((_, @core.ParamValue::Single(value))) =>
          match check_static_segment(page, name, value) {
            Ok(encoded) => out.push(encoded)
            Err(error) => return Err(error)
          }
        _ =>
          return Err(
            page_error(
              source,
              "static_paths entry does not supply param \{name}",
              "supply every pattern param exactly once",
            ),
          )
      }
    } else {
      out.push(percent_encode_segment(segment))
    }
  }
  for (name, _) in entry.params {
    if !used.contains(name) {
      return Err(
        page_error(
          source,
          "static_paths entry supplies \{name}, which the pattern does not declare",
          "supply only the pattern params",
        ),
      )
    }
  }
  Ok("/" + out.join("/"))
}

///|
fn check_static_segment(
  page : PageDecl,
  name : String,
  value : String,
) -> Result[String, @validation.DeclarationError] {
  if value.is_empty() ||
    value.contains("/") ||
    value.any(fn(c) { c.is_control() }) {
    return Err(
      page_error(
        page.pattern.source(),
        "static param \{name} value is empty or contains / or a control character",
        "enumerate single safe segments; a rest value is an array of them",
      ),
    )
  }
  Ok(percent_encode_segment(value))
}

///|
/// Renders every static page (and static error page) to documents.
/// A load that answers not-found or redirect during generation is
/// an error naming the page: there is no document to write.
pub fn Frontend::generate_static(
  self : Frontend,
) -> Result[Array[StaticDocument], @validation.DeclarationError] {
  let documents : Array[StaticDocument] = []
  let seen_paths : Array[String] = []
  for page in self.pages {
    if page.render_mode != StaticRender {
      continue
    }
    let entries = match page.static_paths {
      Some(entries) => entries
      None => [static_path([])]
    }
    if entries.is_empty() {
      return Err(
        page_error(
          page.pattern.source(),
          "static_paths enumerates no concrete paths",
          "enumerate at least one path, or remove the page",
        ),
      )
    }
    for entry in entries {
      let path = match concrete_path(page, entry) {
        Ok(path) => path
        Err(error) => return Err(error)
      }
      if seen_paths.contains(path) {
        return Err(
          page_error(
            page.pattern.source(),
            "static generation produces \{path} twice",
            "enumerate each concrete path once",
          ),
        )
      }
      seen_paths.push(path)
      let request = match
        @core.Request::new(method=@core.Method::Get, path~) {
        Ok(request) => request
        Err(error) => return Err(error)
      }
      let props = match run_load(page, entry.params, request) {
        LoadedProps(props, _) => props
        LoadNotFound =>
          return Err(
            page_error(
              page.pattern.source(),
              "load answered not-found for static path \{path}",
              "static enumeration must name pages that exist",
            ),
          )
        LoadRedirect(_, _) =>
          return Err(
            page_error(
              page.pattern.source(),
              "load answered a redirect for static path \{path}",
              "static pages render documents, not redirects",
            ),
          )
        LoadFailed(reason) =>
          return Err(
            page_error(
              page.pattern.source(),
              "load failed for static path \{path}: \{reason}",
              "fix the page load",
            ),
          )
      }
      let rendered = match
        run_render(self, page, entry.params, props, path) {
        Ok(rendered) => rendered
        Err(reason) =>
          return Err(
            page_error(
              page.pattern.source(),
              "render failed for static path \{path}: \{reason}",
              "fix the page render",
            ),
          )
      }
      let document = match
        assemble_document(
          self, Some(page), rendered.head, rendered.wrapped, Some(props), None,
        ) {
        Ok(document) => document
        Err(error) => return Err(error)
      }
      documents.push({ path, html: document, status: 200, })
    }
  }
  for error_page in self.error_pages {
    if error_page.render_mode != StaticRender {
      continue
    }
    let path = "/\{error_page.status}.html"
    if seen_paths.contains(path) {
      return Err(
        decl_error(
          "invalid_frontend",
          "frontend",
          "static generation produces \{path} twice",
          "move the page that collides with the error document",
        ),
      )
    }
    seen_paths.push(path)
    let context : PageContext = {
      params: [],
      props: @validation.json_object([]),
      islands: self.islands,
      path,
    }
    let render_result = (error_page.render)(context) catch {
      error =>
        return Err(
          decl_error(
            "invalid_frontend",
            "error page \{error_page.status}",
            "render failed: \{error}",
            "fix the error page render",
          ),
        )
    }
    let content = match render_result {
      Ok(html) => html
      Err(reason) =>
        return Err(
          decl_error(
            "invalid_frontend",
            "error page \{error_page.status}",
            "render failed: \{reason}",
            "fix the error page render",
          ),
        )
    }
    let declarations : Array[HeadDecl] = [self.site_head]
    for layout_id in error_page.layouts {
      declarations.push(self.layout(layout_id).head)
    }
    declarations.push(error_page.head)
    let head = match merge_heads(declarations, site=self.site) {
      Ok(head) => head
      Err(error) => return Err(error)
    }
    let mut wrapped = content
    let mut index = error_page.layouts.length() - 1
    while index >= 0 {
      wrapped = (self.layout(error_page.layouts[index]).wrap)(wrapped)
      index -= 1
    }
    let document = match
      assemble_document(self, None, head, wrapped, None, None) {
      Ok(document) => document
      Err(error) => return Err(error)
    }
    documents.push({ path, html: document, status: error_page.status, })
  }
  Ok(documents)
}

///|
pub(all) struct SitemapEntry {
  loc : String
  lastmod : String?
  changefreq : String?
  priority : Double?
}

///|
/// Collects sitemap entries from sitemap-declared pages. The site
/// origin is required; entries are absolute URLs (F-14).
pub fn Frontend::sitemap_entries(
  self : Frontend,
) -> Result[Array[SitemapEntry], @validation.DeclarationError] {
  let site = match self.site {
    Some(site) => site
    None =>
      return Err(
        decl_error(
          "missing_site_origin",
          "sitemap",
          "sitemap entries need a declared site origin",
          "declare the site origin; it is never derived from the Host header",
        ),
      )
  }
  let entries : Array[SitemapEntry] = []
  let seen : Array[String] = []
  for page in self.pages {
    let decl = match page.sitemap {
      Some(decl) => decl
      None => continue
    }
    let paths = if !decl.paths.is_empty() {
      decl.paths
    } else if page.pattern.param_names().is_empty() {
      [page.pattern.source()]
    } else {
      match page.static_paths {
        Some(static_entries) => {
          let concrete : Array[String] = []
          for entry in static_entries {
            match concrete_path(page, entry) {
              Ok(path) => concrete.push(path)
              Err(error) => return Err(error)
            }
          }
          concrete
        }
        None =>
          return Err(
            page_error(
              page.pattern.source(),
              "a parameterized sitemap page needs declared paths",
              "declare sitemap paths for this page",
            ),
          )
      }
    }
    for path in paths {
      let loc = match site.absolute_url(path) {
        Ok(url) => url
        Err(error) => return Err(error)
      }
      if seen.contains(loc) {
        return Err(
          decl_error(
            "invalid_sitemap",
            "sitemap",
            "entry \{loc} is collected twice",
            "declare each sitemap path once",
          ),
        )
      }
      seen.push(loc)
      entries.push({
        loc,
        lastmod: decl.lastmod,
        changefreq: decl.changefreq,
        priority: decl.priority,
      })
    }
  }
  Ok(entries)
}

///|
pub fn render_sitemap(entries : Array[SitemapEntry]) -> String {
  let out : Array[String] = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">",
  ]
  for entry in entries {
    out.push("<url><loc>" + escape_text(entry.loc) + "</loc>")
    match entry.lastmod {
      Some(lastmod) =>
        out.push("<lastmod>" + escape_text(lastmod) + "</lastmod>")
      None => ()
    }
    match entry.changefreq {
      Some(freq) =>
        out.push("<changefreq>" + escape_text(freq) + "</changefreq>")
      None => ()
    }
    match entry.priority {
      Some(priority) => out.push("<priority>\{priority}</priority>")
      None => ()
    }
    out.push("</url>")
  }
  out.push("</urlset>")
  out.join("\n")
}
