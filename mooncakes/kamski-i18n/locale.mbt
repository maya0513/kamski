///|
/// Locale tags (SPEC I-01). The supported BCP 47 subset is
/// `language[-script][-region][-variant...]`, stored canonicalized:
/// language lowercase, script Titlecase, region uppercase, variants
/// lowercase. Extensions, private use, and `und` are rejected at parse
/// time rather than carried as tags nothing can format. A persisted
/// tag goes through the same parse before it is read back.
#derive(Eq, Debug)
pub(all) struct Locale {
  language : String
  script : String?
  region : String?
  variants : Array[String]
}

///|
fn locale_error(text : String, cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_locale",
    "locale \{text}",
    cause,
    "declare a tag like en, ja-JP, or zh-Hant-TW; extensions, private use, and und are not supported",
  )
}

///|
/// Parses and canonicalizes a locale tag (SPEC I-01, IV-01).
pub fn Locale::parse(
  text : String,
) -> Result[Locale, @validation.DeclarationError] {
  if text.is_empty() || text != trim_ws(text) {
    return Err(locale_error(text, "the tag is empty or padded with whitespace"))
  }
  let subtags = split_char(text, '-')
  for subtag in subtags {
    if subtag.is_empty() {
      return Err(locale_error(text, "the tag contains an empty subtag"))
    }
    if subtag.length() == 1 {
      // A single-character subtag starts an extension or private use.
      return Err(
        locale_error(
          text,
          "subtag \{subtag} starts an extension or private-use sequence",
        ),
      )
    }
    if !all_alnum(subtag) {
      return Err(locale_error(text, "subtag \{subtag} is not alphanumeric"))
    }
  }
  let language = subtags[0].to_lower()
  if !all_alpha(language) || language.length() < 2 || language.length() > 3 {
    return Err(
      locale_error(text, "language \{subtags[0]} is not a 2-3 letter code"),
    )
  }
  if language == "und" {
    return Err(
      locale_error(text, "und names no language and cannot be formatted"),
    )
  }
  let mut script : String? = None
  let mut region : String? = None
  let variants : Array[String] = []
  let mut index = 1
  // Script: exactly four letters, only directly after the language.
  if index < subtags.length() &&
    subtags[index].length() == 4 &&
    all_alpha(subtags[index]) {
    script = Some(title_case(subtags[index]))
    index += 1
  }
  // Region: two letters or three digits.
  if index < subtags.length() &&
    (
      (subtags[index].length() == 2 && all_alpha(subtags[index])) ||
      (
        subtags[index].length() == 3 &&
        subtags[index].all(fn(c) { c.is_ascii_digit() })
      )
    ) {
    region = Some(subtags[index].to_upper())
    index += 1
  }
  // Variants: 5-8 alphanumeric, or four starting with a digit.
  while index < subtags.length() {
    let subtag = subtags[index].to_lower()
    let valid = (subtag.length() >= 5 && subtag.length() <= 8) ||
      (subtag.length() == 4 && subtag.to_array()[0].is_ascii_digit())
    if !valid {
      return Err(
        locale_error(
          text,
          "subtag \{subtags[index]} is not a script, region, or variant in this position",
        ),
      )
    }
    if variants.contains(subtag) {
      return Err(locale_error(text, "variant \{subtag} is declared twice"))
    }
    variants.push(subtag)
    index += 1
  }
  Ok({ language, script, region, variants, })
}

///|
pub fn Locale::to_string(self : Locale) -> String {
  let parts : Array[String] = [self.language]
  match self.script {
    Some(script) => parts.push(script)
    None => ()
  }
  match self.region {
    Some(region) => parts.push(region)
    None => ()
  }
  for variant in self.variants {
    parts.push(variant)
  }
  parts.join("-")
}

///|
/// The fallback chain drops variant, then region, then script
/// (SPEC I-01, IV-02): zh-Hant-TW, zh-Hant, zh.
pub fn Locale::fallback_chain(self : Locale) -> Array[Locale] {
  let chain : Array[Locale] = []
  let mut variants = self.variants.copy()
  while !variants.is_empty() {
    chain.push({
      language: self.language,
      script: self.script,
      region: self.region,
      variants: variants.copy(),
    })
    variants = variants[0:variants.length() - 1].to_owned()
  }
  chain.push({
    language: self.language,
    script: self.script,
    region: self.region,
    variants: [],
  })
  if self.region is Some(_) {
    chain.push({
      language: self.language,
      script: self.script,
      region: None,
      variants: [],
    })
  }
  if self.script is Some(_) {
    chain.push({
      language: self.language,
      script: None,
      region: None,
      variants: [],
    })
  }
  chain
}

///|
/// Whether `ancestor` appears in this locale's fallback chain
/// (including itself). Negotiation and catalog fallback share this
/// one definition of ancestry.
pub fn Locale::has_ancestor(self : Locale, ancestor : Locale) -> Bool {
  self
  .fallback_chain()
  .any(fn(candidate) { candidate.to_string() == ancestor.to_string() })
}

///|
#derive(Eq, Debug)
pub(all) enum TextDirection {
  LeftToRight
  RightToLeft
}

///|
pub fn TextDirection::to_string(self : TextDirection) -> String {
  match self {
    LeftToRight => "ltr"
    RightToLeft => "rtl"
  }
}

///|
/// Writing direction. An explicit script wins over the language
/// default, so ar-Latn is ltr and ur-Arab is rtl (SPEC I-01).
pub fn Locale::direction(self : Locale) -> TextDirection {
  match self.script {
    Some(script) =>
      if [
          "Arab", "Hebr", "Thaa", "Nkoo", "Syrc", "Samr", "Mand", "Adlm", "Rohg",
        ].contains(script) {
        RightToLeft
      } else {
        LeftToRight
      }
    None =>
      if ["ar", "he", "fa", "ur", "ps", "sd", "ug", "yi", "dv", "ckb"].contains(
          self.language,
        ) {
        RightToLeft
      } else {
        LeftToRight
      }
  }
}
