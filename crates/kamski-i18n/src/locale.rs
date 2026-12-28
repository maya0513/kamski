use kamski_validation::DeclarationError;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

/// Text direction for the `dir` attribute.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Ltr,
    Rtl,
}

impl Direction {
    pub fn as_str(&self) -> &'static str {
        match self {
            Direction::Ltr => "ltr",
            Direction::Rtl => "rtl",
        }
    }
}

/// Languages written right-to-left in their usual script. Script subtags
/// override this where they are decisive (see `Locale::direction`).
const RTL_LANGUAGES: &[&str] = &[
    "ar", "ckb", "dv", "fa", "he", "iw", "ks", "ku", "ps", "sd", "ug", "ur", "yi",
];

/// A locale tag: the practical BCP 47 subset
/// `language[-script][-region][-variant...]`, stored canonicalized
/// (language lowercase, script titlecase, region uppercase, variants
/// lowercase). Extensions, private use, and `und` are rejected at parse
/// time, since no declaration in this framework can act on them.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Locale {
    language: String,
    script: Option<String>,
    region: Option<String>,
    variants: Vec<String>,
}

fn err(input: &str, cause: &str, fix: &str) -> DeclarationError {
    DeclarationError(format!(
        "locale {input:?} is not a supported BCP 47 tag: {cause}; {fix}"
    ))
}

impl Locale {
    pub fn parse(input: &str) -> Result<Locale, DeclarationError> {
        if input.is_empty() || input != input.trim() {
            return Err(err(
                input,
                "it is empty or padded with whitespace",
                "write a tag like \"ja\", \"ja-JP\", or \"zh-Hant-TW\"",
            ));
        }
        if input.contains('_') {
            return Err(err(
                input,
                "underscores are not BCP 47 separators",
                "use hyphens, e.g. \"en-US\" instead of \"en_US\"",
            ));
        }
        let subtags: Vec<&str> = input.split('-').collect();
        if subtags.iter().any(|s| s.is_empty()) {
            return Err(err(
                input,
                "it contains an empty subtag",
                "remove the doubled or trailing hyphen",
            ));
        }
        let language = subtags[0];
        if language.eq_ignore_ascii_case("x") {
            return Err(err(
                input,
                "private-use tags (\"x-...\") name no language",
                "declare the actual language, e.g. \"ja\"",
            ));
        }
        if !(2..=3).contains(&language.len()) || !language.bytes().all(|b| b.is_ascii_alphabetic())
        {
            return Err(err(
                input,
                "the language subtag must be 2-3 ASCII letters",
                "use an ISO 639 language code like \"en\" or \"ja\"",
            ));
        }
        let language = language.to_ascii_lowercase();
        if language == "und" {
            return Err(err(
                input,
                "\"und\" (undetermined) cannot be a declared locale",
                "declare the actual language, e.g. \"en\"",
            ));
        }
        let mut script = None;
        let mut region = None;
        let mut variants: Vec<String> = Vec::new();
        for subtag in &subtags[1..] {
            let alpha = subtag.bytes().all(|b| b.is_ascii_alphabetic());
            let alnum = subtag.bytes().all(|b| b.is_ascii_alphanumeric());
            if subtag.len() == 1 {
                return Err(err(
                    input,
                    "extension and private-use singletons are not supported",
                    "drop the extension (e.g. \"-u-...\") and declare the base tag",
                ));
            } else if script.is_none()
                && region.is_none()
                && variants.is_empty()
                && subtag.len() == 4
                && alpha
            {
                let lower = subtag.to_ascii_lowercase();
                let mut chars = lower.chars();
                let first = chars.next().unwrap().to_ascii_uppercase();
                script = Some(format!("{first}{}", chars.as_str()));
            } else if region.is_none()
                && variants.is_empty()
                && ((subtag.len() == 2 && alpha)
                    || (subtag.len() == 3 && subtag.bytes().all(|b| b.is_ascii_digit())))
            {
                region = Some(subtag.to_ascii_uppercase());
            } else if alnum
                && ((5..=8).contains(&subtag.len())
                    || (subtag.len() == 4 && subtag.as_bytes()[0].is_ascii_digit()))
            {
                let variant = subtag.to_ascii_lowercase();
                if variants.contains(&variant) {
                    return Err(err(
                        input,
                        "a variant subtag is repeated",
                        "keep each variant once",
                    ));
                }
                variants.push(variant);
            } else {
                return Err(err(
                    input,
                    &format!("subtag {subtag:?} fits no script, region, or variant shape"),
                    "use language[-script][-region][-variant...], e.g. \"zh-Hant-TW\"",
                ));
            }
        }
        Ok(Locale {
            language,
            script,
            region,
            variants,
        })
    }

    pub fn language(&self) -> &str {
        &self.language
    }

    pub fn script(&self) -> Option<&str> {
        self.script.as_deref()
    }

    pub fn region(&self) -> Option<&str> {
        self.region.as_deref()
    }

    pub fn variants(&self) -> &[String] {
        &self.variants
    }

    /// The canonical tag, also the value for `<html lang>` and `hreflang`.
    pub fn as_str(&self) -> String {
        let mut out = self.language.clone();
        if let Some(script) = &self.script {
            out.push('-');
            out.push_str(script);
        }
        if let Some(region) = &self.region {
            out.push('-');
            out.push_str(region);
        }
        for variant in &self.variants {
            out.push('-');
            out.push_str(variant);
        }
        out
    }

    /// This locale followed by progressively less specific ancestors:
    /// variants drop first, then region, then script.
    /// `zh-Hant-TW` -> `zh-Hant-TW`, `zh-Hant`, `zh`.
    pub fn fallback_chain(&self) -> Vec<Locale> {
        let mut chain = vec![self.clone()];
        let mut current = self.clone();
        while !current.variants.is_empty() {
            current.variants.pop();
            chain.push(current.clone());
        }
        if current.region.take().is_some() {
            chain.push(current.clone());
        }
        if current.script.take().is_some() {
            chain.push(current);
        }
        chain
    }

    /// The immediate fallback ancestor, if any.
    pub fn parent(&self) -> Option<Locale> {
        self.fallback_chain().into_iter().nth(1)
    }

    /// Whether `ancestor` appears in this locale's fallback chain
    /// (including the locale itself).
    pub fn falls_back_to(&self, ancestor: &Locale) -> bool {
        self.fallback_chain().contains(ancestor)
    }

    pub fn direction(&self) -> Direction {
        match self.script.as_deref() {
            Some("Arab" | "Hebr" | "Thaa" | "Nkoo" | "Syrc" | "Mend" | "Adlm") => {
                return Direction::Rtl;
            }
            Some(_) => return Direction::Ltr,
            None => {}
        }
        if RTL_LANGUAGES.contains(&self.language.as_str()) {
            Direction::Rtl
        } else {
            Direction::Ltr
        }
    }

    pub fn is_rtl(&self) -> bool {
        self.direction() == Direction::Rtl
    }
}

impl fmt::Display for Locale {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for Locale {
    type Err = DeclarationError;

    fn from_str(s: &str) -> Result<Locale, DeclarationError> {
        Locale::parse(s)
    }
}

impl Serialize for Locale {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.as_str())
    }
}

impl<'de> Deserialize<'de> for Locale {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Locale, D::Error> {
        let text = String::deserialize(deserializer)?;
        Locale::parse(&text).map_err(serde::de::Error::custom)
    }
}
