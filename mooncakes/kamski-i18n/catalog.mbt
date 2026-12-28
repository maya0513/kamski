///|
/// Catalog construction (SPEC I-02). The default locale's dictionary
/// is canonical: every other locale must carry the same keys with the
/// same placeholder kinds, unless it declares a fallback ancestor and
/// partially overrides it. Construction collects every problem and
/// fails once, listing them all, instead of stopping at the first.
#derive(Eq, Debug)
pub(all) enum MissingPolicy {
  /// A missing key is an error (the default; fail closed).
  MissingError
  /// A missing key renders as the key itself.
  MissingKey
  /// A missing key renders as empty text.
  MissingEmpty
}

///|
#derive(Eq, Debug)
pub(all) enum MessageFormatKind {
  IcuFormat
  SimpleFormat
}

///|
struct CatalogEntry {
  locale : Locale
  messages : Array[(String, Array[MessagePart])]
  ancestor : Locale?
}

///|
pub struct Catalog {
  default_locale : Locale
  entries : Array[CatalogEntry]
  formatters : Array[Formatter]
  missing : MissingPolicy
  format_kind : MessageFormatKind
}

///|
/// Builds a catalog from dictionaries: (locale tag, key/message
/// pairs). `fallback_ancestors` pairs a regional variant with the
/// declared ancestor it partially overrides, e.g. ("ja-JP", "ja").
pub fn catalog(
  default_locale~ : String,
  dictionaries~ : Array[(String, Array[(String, String)])],
  fallback_ancestors~ : Array[(String, String)] = [],
  formatters~ : Array[Formatter] = [],
  missing~ : MissingPolicy = MissingError,
  format~ : MessageFormatKind = IcuFormat,
) -> Result[Catalog, @validation.DeclarationError] {
  let problems : Array[String] = []
  let default = match Locale::parse(default_locale) {
    Ok(locale) => locale
    Err(error) => return Err(error)
  }
  // Parse locale tags and reject duplicates before anything else, so
  // later checks can name locales canonically.
  let parsed : Array[(Locale, Array[(String, String)])] = []
  for (tag, messages) in dictionaries {
    match Locale::parse(tag) {
      Err(error) => problems.push(error.cause)
      Ok(locale) => {
        if parsed.any(fn(entry) {
            entry.0.to_string() == locale.to_string()
          }) {
          problems.push("locale \{locale.to_string()} is declared twice")
        } else {
          parsed.push((locale, messages))
        }
      }
    }
  }
  let ancestors : Array[(String, Locale)] = []
  for (tag, ancestor_tag) in fallback_ancestors {
    match (Locale::parse(tag), Locale::parse(ancestor_tag)) {
      (Ok(locale), Ok(ancestor)) => {
        if !locale.has_ancestor(ancestor) ||
          locale.to_string() == ancestor.to_string() {
          problems.push(
            "\{ancestor.to_string()} is not a fallback ancestor of \{locale.to_string()}",
          )
        } else if !parsed.any(fn(entry) {
            entry.0.to_string() == ancestor.to_string()
          }) {
          problems.push(
            "fallback ancestor \{ancestor.to_string()} of \{locale.to_string()} is not a declared locale",
          )
        } else if ancestors.any(fn(entry) {
            entry.0 == locale.to_string()
          }) {
          problems.push(
            "locale \{locale.to_string()} declares two fallback ancestors",
          )
        } else {
          ancestors.push((locale.to_string(), ancestor))
        }
      }
      (Err(error), _) => problems.push(error.cause)
      (_, Err(error)) => problems.push(error.cause)
    }
  }
  let canonical = find_in(parsed, fn(entry) {
    entry.0.to_string() == default.to_string()
  })
  let canonical_messages = match canonical {
    Some(entry) => entry.1
    None => {
      problems.push(
        "the default locale \{default.to_string()} has no dictionary",
      )
      []
    }
  }
  // Parse every message once; the parsed form is what rendering uses,
  // so a message that cannot parse cannot reach a reader.
  let entries : Array[CatalogEntry] = []
  let canonical_kinds : Array[(String, Array[(String, String)])] = []
  for (locale, messages) in parsed {
    let parsed_messages : Array[(String, Array[MessagePart])] = []
    let seen_keys : Array[String] = []
    for (key, text) in messages {
      if key.is_empty() {
        problems.push("locale \{locale.to_string()} declares an empty key")
        continue
      }
      if seen_keys.contains(key) {
        problems.push(
          "locale \{locale.to_string()} declares key \{key} twice",
        )
        continue
      }
      seen_keys.push(key)
      let location = "message \{locale.to_string()}.\{key}"
      let parts = match format {
        IcuFormat =>
          match parse_message(text, location) {
            Ok(parts) => Some(parts)
            Err(error) => {
              problems.push("\{location}: \{error.cause}")
              None
            }
          }
        SimpleFormat => Some(parse_simple_message(text))
      }
      match parts {
        Some(parts) => {
          match placeholder_kinds(parts, location) {
            Ok(kinds) => {
              parsed_messages.push((key, parts))
              if locale.to_string() == default.to_string() {
                canonical_kinds.push((key, kinds))
              }
            }
            Err(error) => problems.push("\{location}: \{error.cause}")
          }
        }
        None => ()
      }
    }
    let ancestor = match
      find_in(ancestors, fn(entry) { entry.0 == locale.to_string() }) {
      Some(entry) => Some(entry.1)
      None => None
    }
    entries.push({ locale, messages: parsed_messages, ancestor, })
    // Formatter coverage is a construction fact (I-04).
    if resolve_formatter(formatters, locale) is None {
      problems.push(
        "locale \{locale.to_string()} has no formatter: en and ja are built in, others need a declared formatter",
      )
    }
  }
  // Completeness against the canonical dictionary.
  for entry in entries {
    if entry.locale.to_string() == default.to_string() {
      continue
    }
    let partial = entry.ancestor is Some(_)
    for (key, _) in canonical_messages {
      if !entry.messages.any(fn(message) { message.0 == key }) && !partial {
        problems.push(
          "locale \{entry.locale.to_string()} is missing key \{key}",
        )
      }
    }
    for (key, parts) in entry.messages {
      match find_in(canonical_kinds, fn(item) { item.0 == key }) {
        None =>
          problems.push(
            "locale \{entry.locale.to_string()} declares key \{key}, which the default locale does not have",
          )
        Some((_, expected_kinds)) => {
          let location = "message \{entry.locale.to_string()}.\{key}"
          match placeholder_kinds(parts, location) {
            Ok(kinds) => {
              for (name, kind) in expected_kinds {
                match find_in(kinds, fn(item) { item.0 == name }) {
                  None =>
                    problems.push(
                      "\{location} is missing placeholder \{name} (\{kind})",
                    )
                  Some((_, actual)) =>
                    if actual != kind {
                      problems.push(
                        "\{location} placeholder \{name} is \{actual}, but the default locale declares \{kind}",
                      )
                    }
                }
              }
              for (name, _) in kinds {
                if !expected_kinds.any(fn(item) { item.0 == name }) {
                  problems.push(
                    "\{location} adds placeholder \{name}, which the default locale does not declare",
                  )
                }
              }
            }
            Err(error) => problems.push("\{location}: \{error.cause}")
          }
        }
      }
    }
  }
  if !problems.is_empty() {
    return Err(
      decl_error(
        "invalid_catalog",
        "catalog",
        problems.join("; "),
        "fix every listed problem; the default locale dictionary is canonical",
      ),
    )
  }
  Ok({
    default_locale: default,
    entries,
    formatters: formatters.copy(),
    missing,
    format_kind: format,
  })
}

///|
/// Builds a catalog from a JSON dictionary object:
/// `{ "en": { "key": "message" }, "ja": { ... } }`. The same
/// construction checks apply; a non-string message is a problem, not
/// a skipped entry.
pub fn catalog_from_json(
  default_locale~ : String,
  dictionaries~ : @json.Json,
  fallback_ancestors~ : Array[(String, String)] = [],
  formatters~ : Array[Formatter] = [],
  missing~ : MissingPolicy = MissingError,
  format~ : MessageFormatKind = IcuFormat,
) -> Result[Catalog, @validation.DeclarationError] {
  let parsed : Array[(String, Array[(String, String)])] = []
  match dictionaries {
    @json.Json::Object(locales) => {
      for tag, dictionary in locales {
        match dictionary {
          @json.Json::Object(messages) => {
            let pairs : Array[(String, String)] = []
            for key, value in messages {
              match value {
                @json.Json::String(text) => pairs.push((key, text))
                _ =>
                  return Err(
                    decl_error(
                      "invalid_catalog",
                      "catalog",
                      "message \{tag}.\{key} is not a string",
                      "declare every message as a string",
                    ),
                  )
              }
            }
            parsed.push((tag, pairs))
          }
          _ =>
            return Err(
              decl_error(
                "invalid_catalog",
                "catalog",
                "dictionary \{tag} is not an object of messages",
                "declare each locale as an object of key to message",
              ),
            )
        }
      }
    }
    _ =>
      return Err(
        decl_error(
          "invalid_catalog",
          "catalog",
          "the dictionaries value is not an object keyed by locale",
          "pass an object like {\"en\": {\"key\": \"message\"}}",
        ),
      )
  }
  catalog(
    default_locale~,
    dictionaries=parsed,
    fallback_ancestors~,
    formatters~,
    missing~,
    format~,
  )
}
