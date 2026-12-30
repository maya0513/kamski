///|
pub fn Catalog::default_locale(self : Catalog) -> Locale {
  self.default_locale
}

///|
pub fn Catalog::locales(self : Catalog) -> Array[Locale] {
  self.entries.map(fn(entry) { entry.locale })
}

///|
/// The declared locale a requested tag resolves to, by fallback
/// truncation. An undeclared language is an error: rendering the
/// default while claiming the requested locale would be a lie.
pub fn Catalog::resolve_locale(
  self : Catalog,
  tag : String,
) -> Result[Locale, @validation.DeclarationError] {
  match Locale::parse(tag) {
    Err(error) => Err(error)
    Ok(requested) => {
      for candidate in requested.fallback_chain() {
        match
          find_in(self.entries, fn(entry) {
            entry.locale.to_string() == candidate.to_string()
          }) {
          Some(entry) => return Ok(entry.locale)
          None => ()
        }
      }
      Err(
        decl_error(
          "unknown_locale",
          "catalog",
          "locale \{requested.to_string()} is not declared in this catalog",
          "declare the locale or negotiate one of the declared locales",
        ),
      )
    }
  }
}

///|
fn Catalog::entry_for(self : Catalog, locale : Locale) -> CatalogEntry? {
  find_in(self.entries, fn(entry) {
    entry.locale.to_string() == locale.to_string()
  })
}

///|
/// Formats one message. Lookup walks the declared fallback ancestor
/// chain, then fallback truncation, so a partial regional override
/// reads its missing keys from its ancestor (IV-04).
pub fn Catalog::format_message(
  self : Catalog,
  locale_tag : String,
  key : String,
  args~ : Array[(String, @json.Json)] = [],
) -> Result[String, @validation.DeclarationError] {
  let locale = match self.resolve_locale(locale_tag) {
    Ok(locale) => locale
    Err(error) => return Err(error)
  }
  let mut current : Locale? = Some(locale)
  let visited : Array[String] = []
  while current is Some(at) {
    if visited.contains(at.to_string()) {
      break
    }
    visited.push(at.to_string())
    match self.entry_for(at) {
      Some(entry) =>
        match find_in(entry.messages, fn(message) { message.0 == key }) {
          Some((_, parts)) => {
            let formatter = resolve_formatter(self.formatters, at).unwrap()
            return render_parts(
              parts,
              args,
              formatter,
              at,
              None,
              "message \{at.to_string()}.\{key}",
            )
          }
          None =>
            current = match entry.ancestor {
              Some(ancestor) => Some(ancestor)
              None => {
                // Truncate one fallback level at a time.
                let chain = at.fallback_chain()
                let mut next : Locale? = None
                for candidate in chain {
                  if candidate.to_string() != at.to_string() &&
                    self.entry_for(candidate) is Some(_) {
                    next = Some(candidate)
                    break
                  }
                }
                next
              }
            }
        }
      None => current = None
    }
  }
  match self.missing {
    MissingError =>
      Err(
        decl_error(
          "missing_message",
          "catalog",
          "key \{key} has no message for locale \{locale.to_string()}",
          "declare the key in the default locale dictionary",
        ),
      )
    MissingKey => Ok(key)
    MissingEmpty => Ok("")
  }
}

///|
/// The placeholder declaration of a canonical message: (name, kind)
/// pairs. Typed accessor generation and audits read this instead of
/// re-parsing message text.
pub fn Catalog::placeholders(
  self : Catalog,
  key : String,
) -> Result[Array[(String, String)], @validation.DeclarationError] {
  match self.entry_for(self.default_locale) {
    Some(entry) =>
      match find_in(entry.messages, fn(message) { message.0 == key }) {
        Some((_, parts)) =>
          placeholder_kinds(
            parts,
            "message \{self.default_locale.to_string()}.\{key}",
          )
        None =>
          Err(
            decl_error(
              "missing_message",
              "catalog",
              "key \{key} is not declared in the default locale",
              "declare the key before generating accessors for it",
            ),
          )
      }
    None =>
      Err(
        decl_error(
          "invalid_catalog", "catalog", "the default locale is missing", "rebuild the catalog",
        ),
      )
  }
}

///|
/// A validation message in the catalog's locale (SPEC V-03): the
/// catalog overrides by issue code, and the built-in template is the
/// fallback. Returns None only for an unknown code with no override.
pub fn localized_validation_message(
  catalog : Catalog,
  locale_tag : String,
  code : String,
  params~ : Array[(String, @json.Json)] = [],
) -> Result[String?, @validation.DeclarationError] {
  match catalog.placeholders(code) {
    Ok(_) =>
      // Catalog messages use ICU placeholders; validation params are
      // the same name/value pairs.
      match catalog.format_message(locale_tag, code, args=params) {
        Ok(text) => Ok(Some(text))
        Err(error) => Err(error)
      }
    Err(_) => Ok(@validation.validation_message(code, params))
  }
}
