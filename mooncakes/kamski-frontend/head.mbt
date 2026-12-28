///|
/// Head declarations and merging (SPEC F-12). Merge order is site
/// default, then layouts outer to inner, then the page. Title is
/// single with the last non-empty declaration winning; meta entries
/// dedupe by identifying attribute, canonical is single, alternates
/// dedupe by hreflang, all later-wins. og:title is synthesized from
/// the title when undeclared. Canonical, alternate, og:url, and
/// og:image must be absolute http(s) URLs or absolute paths resolved
/// against the declared site origin; a relative href without a site
/// is an error, never a Host guess.
pub(all) struct MetaDecl {
  identifier_kind : String
  identifier : String
  content : String
}

///|
pub fn meta_name(name : String, content : String) -> MetaDecl {
  { identifier_kind: "name", identifier: name.to_lower(), content, }
}

///|
pub fn meta_property(property : String, content : String) -> MetaDecl {
  { identifier_kind: "property", identifier: property.to_lower(), content, }
}

///|
pub fn meta_http_equiv(equiv : String, content : String) -> MetaDecl {
  { identifier_kind: "http-equiv", identifier: equiv.to_lower(), content, }
}

///|
pub(all) struct HeadDecl {
  title : String?
  metas : Array[MetaDecl]
  canonical : String?
  alternates : Array[(String, String)]
}

///|
pub fn head_decl(
  title~ : String? = None,
  metas~ : Array[MetaDecl] = [],
  canonical~ : String? = None,
  alternates~ : Array[(String, String)] = [],
) -> Result[HeadDecl, @validation.DeclarationError] {
  for meta in metas {
    if meta.identifier.is_empty() ||
      meta.identifier.any(fn(c) { c.is_control() || c == ' ' }) {
      return Err(
        decl_error(
          "invalid_head",
          "head",
          "meta \{meta.identifier_kind} \{meta.identifier} is not a valid identifier",
          "declare meta entries with a name, property, or http-equiv identifier",
        ),
      )
    }
  }
  for (hreflang, _) in alternates {
    if hreflang != "x-default" {
      match @i18n.Locale::parse(hreflang) {
        Ok(_) => ()
        Err(error) => return Err(error)
      }
    }
  }
  Ok({
    title,
    metas: metas.copy(),
    canonical,
    alternates: alternates.copy(),
  })
}

///|
pub(all) struct MergedHead {
  title : String?
  metas : Array[MetaDecl]
  canonical : String?
  alternates : Array[(String, String)]
}

///|
fn resolve_head_url(
  href : String,
  site : @core.SiteOrigin?,
  what : String,
) -> Result[String, @validation.DeclarationError] {
  let lowered = href.to_lower()
  if lowered.has_prefix("https://") || lowered.has_prefix("http://") {
    if href.any(fn(c) { c.is_control() || c == ' ' }) {
      return Err(
        decl_error(
          "invalid_head",
          "head",
          "\{what} \{href} is not a valid absolute URL",
          "declare an absolute http(s) URL or an absolute path",
        ),
      )
    }
    return Ok(href)
  }
  if href.has_prefix("/") && !href.has_prefix("//") {
    return @core.absolute_site_url(site, href)
  }
  Err(
    decl_error(
      "invalid_head",
      "head",
      "\{what} \{href} is relative and cannot be resolved",
      "declare an absolute http(s) URL or an absolute path with a site origin",
    ),
  )
}

///|
/// Merges head declarations in order (site, layouts, page).
pub fn merge_heads(
  declarations : Array[HeadDecl],
  site~ : @core.SiteOrigin? = None,
) -> Result[MergedHead, @validation.DeclarationError] {
  let mut title : String? = None
  let metas : Array[MetaDecl] = []
  let mut canonical : String? = None
  let alternates : Array[(String, String)] = []
  for declaration in declarations {
    match declaration.title {
      Some(text) if !trim_ws(text).is_empty() => title = Some(text)
      _ => ()
    }
    for meta in declaration.metas {
      let existing = metas
        .mapi(fn(index, candidate) { (index, candidate) })
        .filter(fn(pair) {
          pair.1.identifier_kind == meta.identifier_kind &&
          pair.1.identifier == meta.identifier
        })
      match existing.first_or_none() {
        Some((index, _)) => metas[index] = meta
        None => metas.push(meta)
      }
    }
    match declaration.canonical {
      Some(href) => canonical = Some(href)
      None => ()
    }
    for (hreflang, href) in declaration.alternates {
      let existing = alternates
        .mapi(fn(index, candidate) { (index, candidate) })
        .filter(fn(pair) { pair.1.0 == hreflang })
      match existing.first_or_none() {
        Some((index, _)) => alternates[index] = (hreflang, href)
        None => alternates.push((hreflang, href))
      }
    }
  }
  // Resolve URLs that must be absolute.
  let canonical = match canonical {
    Some(href) =>
      match resolve_head_url(href, site, "canonical") {
        Ok(url) => Some(url)
        Err(error) => return Err(error)
      }
    None => None
  }
  let resolved_alternates : Array[(String, String)] = []
  for (hreflang, href) in alternates {
    match resolve_head_url(href, site, "alternate \{hreflang}") {
      Ok(url) => resolved_alternates.push((hreflang, url))
      Err(error) => return Err(error)
    }
  }
  let resolved_metas : Array[MetaDecl] = []
  for meta in metas {
    if meta.identifier_kind == "property" &&
      (meta.identifier == "og:url" || meta.identifier == "og:image") {
      match resolve_head_url(meta.content, site, meta.identifier) {
        Ok(url) =>
          resolved_metas.push({
            identifier_kind: meta.identifier_kind,
            identifier: meta.identifier,
            content: url,
          })
        Err(error) => return Err(error)
      }
    } else {
      resolved_metas.push(meta)
    }
  }
  // og:title from the title when undeclared.
  match title {
    Some(text) =>
      if !resolved_metas.any(fn(meta) {
          meta.identifier_kind == "property" &&
          meta.identifier == "og:title"
        }) {
        resolved_metas.push(meta_property("og:title", text))
      }
    None => ()
  }
  Ok({
    title,
    metas: resolved_metas,
    canonical,
    alternates: resolved_alternates,
  })
}

///|
pub fn render_head(head : MergedHead) -> String {
  let out : Array[String] = []
  match head.title {
    Some(title) => out.push("<title>" + escape_text(title) + "</title>")
    None => ()
  }
  for meta in head.metas {
    out.push(
      "<meta " +
      meta.identifier_kind +
      "=\"" +
      escape_attr(meta.identifier) +
      "\" content=\"" +
      escape_attr(meta.content) +
      "\">",
    )
  }
  match head.canonical {
    Some(href) =>
      out.push("<link rel=\"canonical\" href=\"" + escape_attr(href) + "\">")
    None => ()
  }
  for (hreflang, href) in head.alternates {
    out.push(
      "<link rel=\"alternate\" hreflang=\"" +
      escape_attr(hreflang) +
      "\" href=\"" +
      escape_attr(href) +
      "\">",
    )
  }
  out.join("")
}
