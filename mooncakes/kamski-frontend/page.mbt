///|
/// Page declarations (SPEC F-01, F-04..F-06, F-11, F-14). Render
/// mode and navigation mode combine only as the table allows:
/// static and server pages navigate by document or swap, client
/// pages by document or spa. Anything else is a declaration error,
/// as are inert declarations like a page cache on a static page or
/// a client script on a server page.
#derive(Eq, Debug)
pub(all) enum RenderMode {
  StaticRender
  ServerRender
  ClientRender
}

///|
#derive(Eq, Debug)
pub(all) enum NavigationMode {
  DocumentNavigation
  SwapNavigation
  SpaNavigation
}

///|
/// What load returns (F-05): props, not-found, or a redirect.
/// Dynamic cache tags ride with props and join the declared tag
/// templates for invalidation (F-22).
pub(all) enum LoadResult {
  PropsResult(@json.Json, Array[String])
  NotFoundResult
  RedirectResult(String, Int32)
}

///|
pub fn props_result(
  props : @json.Json,
  dynamic_tags~ : Array[String] = [],
) -> LoadResult {
  PropsResult(@validation.clone_json(props), dynamic_tags.copy())
}

///|
pub fn not_found_result() -> LoadResult {
  NotFoundResult
}

///|
pub fn redirect_result(
  location : String,
  status~ : Int32 = 302,
) -> LoadResult {
  RedirectResult(location, status)
}

///|
pub(all) struct PageLoadContext {
  params : Array[(String, @core.ParamValue)]
  query : String
  headers : @core.Headers
  path : String
}

///|
pub fn PageLoadContext::param(self : PageLoadContext, name : String) -> String? {
    match find_in(self.params, fn(entry) { entry.0 == name }) {
      Some((_, @core.ParamValue::Single(value))) => Some(value)
      _ => None
    }
  }

pub fn PageLoadContext::rest_param(
  self : PageLoadContext,
  name : String,
) -> Array[String]? {
    match find_in(self.params, fn(entry) { entry.0 == name }) {
      Some((_, @core.ParamValue::Rest(values))) => Some(values.copy())
      _ => None
    }
  }

///|
pub(all) struct PageContext {
  params : Array[(String, @core.ParamValue)]
  props : @json.Json
  islands : IslandSet
  path : String
}

///|
pub fn PageContext::param(self : PageContext, name : String) -> String? {
    match find_in(self.params, fn(entry) { entry.0 == name }) {
      Some((_, @core.ParamValue::Single(value))) => Some(value)
      _ => None
    }
  }

///|
/// A page cache declaration (F-06): TTL, tag templates with {param}
/// placeholders (a rest placeholder expands segments joined by /),
/// and vary header names that split the cache key.
pub(all) struct PageCacheDecl {
  ttl_ms : Int64
  tag_templates : Array[String]
  vary : Array[String]
}

///|
fn valid_tag_text(tag : String) -> Bool {
  !tag.is_empty() &&
  tag.length() <= 128 &&
  tag.all(fn(c) {
    (c.is_ascii_alphabetic() || c.is_ascii_digit()) ||
    c == '-' ||
    c == '_' ||
    c == ':' ||
    c == '/' ||
    c == '.'
  })
}

///|
pub fn page_cache_decl(
  ttl_seconds~ : Int64,
  tags~ : Array[String] = [],
  vary~ : Array[String] = [],
) -> Result[PageCacheDecl, @validation.DeclarationError] {
  if ttl_seconds <= 0L || ttl_seconds > 86400L * 30L {
    return Err(
      decl_error(
        "invalid_page_cache",
        "page cache",
        "ttl \{ttl_seconds} seconds is outside 1..2592000",
        "declare a TTL between one second and thirty days",
      ),
    )
  }
  if tags.length() > 32 {
    return Err(
      decl_error(
        "invalid_page_cache",
        "page cache",
        "\{tags.length()} tag templates exceed the cap of 32",
        "declare fewer tag templates",
      ),
    )
  }
  for template in tags {
    // Placeholders are {name}; the rest must be valid tag text.
    let chars = template.to_array()
    let mut i = 0
    let literal : Array[Char] = []
    while i < chars.length() {
      if chars[i] == '{' {
        let mut j = i + 1
        while j < chars.length() && chars[j] != '}' {
          j += 1
        }
        if j >= chars.length() || j == i + 1 {
          return Err(
            decl_error(
              "invalid_page_cache",
              "page cache",
              "tag template \{template} has a malformed placeholder",
              "write placeholders as {param}",
            ),
          )
        }
        i = j + 1
      } else if chars[i] == '}' {
        return Err(
          decl_error(
            "invalid_page_cache",
            "page cache",
            "tag template \{template} has an unmatched }",
            "write placeholders as {param}",
          ),
        )
      } else {
        literal.push(chars[i])
        i += 1
      }
    }
    if !literal.is_empty() &&
      !valid_tag_text(String::from_array(literal[:])) {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "tag template \{template} contains characters a tag cannot carry",
          "use letters, digits, -, _, :, /, and . in tags",
        ),
      )
    }
  }
  let vary_names : Array[String] = []
  for name in vary {
    let lowered = name.to_lower()
    if !valid_attr_name(lowered) {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "vary header \{name} is not a valid header name",
          "declare vary with header names like accept-language",
        ),
      )
    }
    if lowered == "cookie" || lowered == "authorization" {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "vary on \{lowered} is inert: requests carrying it bypass the cache",
          "remove \{lowered} from vary",
        ),
      )
    }
    if vary_names.contains(lowered) {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "vary header \{lowered} is declared twice",
          "declare each vary header once",
        ),
      )
    }
    vary_names.push(lowered)
  }
  Ok({ ttl_ms: ttl_seconds * 1000L, tag_templates: tags.copy(), vary: vary_names, })
}

///|
/// Expands tag templates against matched params. A placeholder the
/// pattern does not declare is an error, not an empty expansion.
fn expand_tags(
  decl : PageCacheDecl,
  params : Array[(String, @core.ParamValue)],
  dynamic_tags : Array[String],
) -> Result[Array[String], @validation.DeclarationError] {
  let tags : Array[String] = []
  for template in decl.tag_templates {
    let chars = template.to_array()
    let mut out = ""
    let mut i = 0
    while i < chars.length() {
      if chars[i] == '{' {
        let mut j = i + 1
        while chars[j] != '}' {
          j += 1
        }
        let name = String::from_array(chars[i + 1:j])
        match find_in(params, fn(entry) { entry.0 == name }) {
          Some((_, @core.ParamValue::Single(value))) => out += value
          Some((_, @core.ParamValue::Rest(values))) => out += values.join("/")
          None =>
            return Err(
              decl_error(
                "invalid_page_cache",
                "page cache",
                "tag template \{template} names param \{name}, which the page pattern does not declare",
                "use a placeholder from the page pattern",
              ),
            )
        }
        i = j + 1
      } else {
        out += chars[i].to_string()
        i += 1
      }
    }
    if !valid_tag_text(out) {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "expanded tag \{out} is not a valid tag",
          "keep param values inside tag characters",
        ),
      )
    }
    if !tags.contains(out) {
      tags.push(out)
    }
  }
  for tag in dynamic_tags {
    if !valid_tag_text(tag) {
      return Err(
        decl_error(
          "invalid_page_cache",
          "page cache",
          "dynamic tag \{tag} is not a valid tag",
          "return dynamic tags with letters, digits, -, _, :, /, and .",
        ),
      )
    }
    if !tags.contains(tag) {
      tags.push(tag)
    }
  }
  if tags.length() > 64 {
    return Err(
      decl_error(
        "invalid_page_cache",
        "page cache",
        "\{tags.length()} tags exceed the cap of 64",
        "declare and return fewer tags",
      ),
    )
  }
  Ok(tags)
}

///|
/// A sitemap declaration (F-14): concrete paths for a parameterized
/// page, plus the optional sitemap fields.
pub(all) struct SitemapDecl {
  paths : Array[String]
  lastmod : String?
  changefreq : String?
  priority : Double?
}

///|
pub fn sitemap_decl(
  paths~ : Array[String] = [],
  lastmod~ : String? = None,
  changefreq~ : String? = None,
  priority~ : Double? = None,
) -> Result[SitemapDecl, @validation.DeclarationError] {
  for path in paths {
    if !path.has_prefix("/") || path.has_prefix("//") ||
      path.any(fn(c) { c.is_control() || c == ' ' }) {
      return Err(
        decl_error(
          "invalid_sitemap",
          "sitemap",
          "path \{path} is not an absolute path",
          "declare concrete absolute paths",
        ),
      )
    }
  }
  match lastmod {
    Some(date) =>
      if !@validation.is_valid_date(date) {
        return Err(
          decl_error(
            "invalid_sitemap",
            "sitemap",
            "lastmod \{date} is not a YYYY-MM-DD date",
            "declare lastmod as a calendar date",
          ),
        )
      }
    None => ()
  }
  match changefreq {
    Some(freq) =>
      if !["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"]
        .contains(freq) {
        return Err(
          decl_error(
            "invalid_sitemap",
            "sitemap",
            "changefreq \{freq} is not a sitemap frequency",
            "use always, hourly, daily, weekly, monthly, yearly, or never",
          ),
        )
      }
    None => ()
  }
  match priority {
    Some(value) =>
      if value < 0.0 || value > 1.0 {
        return Err(
          decl_error(
            "invalid_sitemap",
            "sitemap",
            "priority \{value} is outside 0.0..1.0",
            "declare a priority between 0.0 and 1.0",
          ),
        )
      }
    None => ()
  }
  Ok({ paths: paths.copy(), lastmod, changefreq, priority, })
}
