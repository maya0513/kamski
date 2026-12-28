///|
/// Localized paths and hreflang alternates (SPEC I-06). The default
/// locale carries no prefix unless the declaration says otherwise.
/// Query and fragment suffixes are preserved verbatim. Splitting a
/// prefix back off matches only the canonical declared form: a
/// differently-cased segment is a path segment, not a locale.
pub struct LocalizedPaths {
  catalog : Catalog
  prefix_default : Bool
}

///|
pub fn localized_paths(
  catalog : Catalog,
  prefix_default~ : Bool = false,
) -> LocalizedPaths {
  { catalog, prefix_default, }
}

///|
fn split_suffix(path : String) -> (String, String) {
  let chars = path.to_array()
  for i, c in chars {
    if c == '?' || c == '#' {
      return (path[0:i].to_owned(), path[i:].to_owned())
    }
  }
  (path, "")
}

///|
fn check_localizable_path(
  path : String,
) -> Result[(String, String), @validation.DeclarationError] {
  let (base, suffix) = split_suffix(path)
  if !base.has_prefix("/") ||
    base.has_prefix("//") ||
    base.any(fn(c) { c.is_control() || c == ' ' }) {
    return Err(
      decl_error(
        "invalid_localized_path",
        "localized path",
        "path \{path} is not an absolute path",
        "pass a path starting with a single /",
      ),
    )
  }
  Ok((base, suffix))
}

///|
/// The localized form of `path` for a declared locale (IV-09).
pub fn LocalizedPaths::localize(
  self : LocalizedPaths,
  path : String,
  locale_tag : String,
) -> Result[String, @validation.DeclarationError] {
  let locale = match self.catalog.resolve_locale(locale_tag) {
    Ok(locale) => locale
    Err(error) => return Err(error)
  }
  // The resolved locale must be the requested one: localizing to a
  // truncated ancestor while naming the descendant would mislabel
  // the URL.
  match Locale::parse(locale_tag) {
    Ok(requested) =>
      if requested.to_string() != locale.to_string() {
        return Err(
          decl_error(
            "unknown_locale",
            "localized path",
            "locale \{requested.to_string()} is not declared; only its ancestor \{locale.to_string()} is",
            "localize to a declared locale",
          ),
        )
      }
    Err(error) => return Err(error)
  }
  match check_localizable_path(path) {
    Err(error) => Err(error)
    Ok((base, suffix)) => {
      let is_default = locale.to_string() ==
        self.catalog.default_locale.to_string()
      if is_default && !self.prefix_default {
        Ok(base + suffix)
      } else if base == "/" {
        Ok("/" + locale.to_string() + "/" + suffix)
      } else {
        Ok("/" + locale.to_string() + base + suffix)
      }
    }
  }
}

///|
/// Splits a locale prefix off a path. Returns the locale and the
/// unprefixed path, or None and the path unchanged when the first
/// segment is not a canonical declared prefix.
pub fn LocalizedPaths::split(
  self : LocalizedPaths,
  path : String,
) -> Result[(Locale?, String), @validation.DeclarationError] {
  match check_localizable_path(path) {
    Err(error) => Err(error)
    Ok((base, suffix)) => {
      let segments = split_char(base, '/')
      // segments[0] is empty (leading slash).
      if segments.length() < 2 || segments[1].is_empty() {
        return Ok((None, base + suffix))
      }
      let first = segments[1]
      match
        find_in(self.catalog.locales(), fn(locale) {
          locale.to_string() == first
        }) {
        None => Ok((None, base + suffix))
        Some(locale) => {
          let is_default = locale.to_string() ==
            self.catalog.default_locale.to_string()
          if is_default && !self.prefix_default {
            return Ok((None, base + suffix))
          }
          let rest = "/" + segments[2:].join("/")
          Ok((Some(locale), rest + suffix))
        }
      }
    }
  }
}

///|
/// Hreflang alternates for a path: one absolute URL per declared
/// locale (restricted to `available` when given), plus an x-default
/// entry pointing at the default locale form when requested. The
/// site origin is the core type, shared with backend and frontend
/// (R-04); without it there is no absolute URL to invent.
pub fn LocalizedPaths::hreflang_alternates(
  self : LocalizedPaths,
  site : @core.SiteOrigin,
  path : String,
  available~ : Array[String]? = None,
  x_default~ : Bool = true,
) -> Result[Array[(String, String)], @validation.DeclarationError] {
  let locales = match available {
    None => self.catalog.locales()
    Some(tags) => {
      let chosen : Array[Locale] = []
      for tag in tags {
        match Locale::parse(tag) {
          Err(error) => return Err(error)
          Ok(requested) =>
            match
              find_in(self.catalog.locales(), fn(locale) {
                locale.to_string() == requested.to_string()
              }) {
              Some(locale) => chosen.push(locale)
              None =>
                return Err(
                  decl_error(
                    "unknown_locale",
                    "hreflang alternates",
                    "available locale \{requested.to_string()} is not declared in the catalog",
                    "list only declared locales as available",
                  ),
                )
            }
        }
      }
      chosen
    }
  }
  let alternates : Array[(String, String)] = []
  for locale in locales {
    match self.localize(path, locale.to_string()) {
      Err(error) => return Err(error)
      Ok(localized) =>
        match site.absolute_url(localized) {
          Ok(url) => alternates.push((locale.to_string(), url))
          Err(error) => return Err(error)
        }
    }
  }
  if x_default {
    match self.localize(path, self.catalog.default_locale.to_string()) {
      Err(error) => return Err(error)
      Ok(localized) =>
        match site.absolute_url(localized) {
          Ok(url) => alternates.push(("x-default", url))
          Err(error) => return Err(error)
        }
    }
  }
  Ok(alternates)
}
