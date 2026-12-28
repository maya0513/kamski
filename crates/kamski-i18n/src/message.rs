use crate::error::{FormatError, MessageParseError};
use crate::format::{DateStyle, DateTime, LocaleFormatter, NumberStyle};
use crate::locale::Locale;
use std::collections::BTreeMap;

/// Which message syntax a catalog declares. `Simple` dictionaries are never
/// parsed as ICU (spec I-05), so `{count, plural, ...}` stays literal text
/// apart from `{name}` substitution.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MessageFormat {
    #[default]
    Icu,
    Simple,
}

/// One argument value supplied at format time.
#[derive(Clone, Debug, PartialEq)]
pub enum ArgValue {
    Text(String),
    Number(f64),
    Bool(bool),
    Date(DateTime),
}

impl ArgValue {
    fn kind_name(&self) -> &'static str {
        match self {
            ArgValue::Text(_) => "text",
            ArgValue::Number(_) => "number",
            ArgValue::Bool(_) => "boolean",
            ArgValue::Date(_) => "date",
        }
    }
}

impl From<&str> for ArgValue {
    fn from(value: &str) -> ArgValue {
        ArgValue::Text(value.to_string())
    }
}
impl From<String> for ArgValue {
    fn from(value: String) -> ArgValue {
        ArgValue::Text(value)
    }
}
impl From<f64> for ArgValue {
    fn from(value: f64) -> ArgValue {
        ArgValue::Number(value)
    }
}
impl From<i64> for ArgValue {
    fn from(value: i64) -> ArgValue {
        ArgValue::Number(value as f64)
    }
}
impl From<i32> for ArgValue {
    fn from(value: i32) -> ArgValue {
        ArgValue::Number(value as f64)
    }
}
impl From<usize> for ArgValue {
    fn from(value: usize) -> ArgValue {
        ArgValue::Number(value as f64)
    }
}
impl From<bool> for ArgValue {
    fn from(value: bool) -> ArgValue {
        ArgValue::Bool(value)
    }
}
impl From<DateTime> for ArgValue {
    fn from(value: DateTime) -> ArgValue {
        ArgValue::Date(value)
    }
}

/// Named arguments for one message.
pub type Args = BTreeMap<String, ArgValue>;

/// Build [`Args`] inline: `args!{ name: "Maya", count: 3 }`.
#[macro_export]
macro_rules! args {
    ($($name:ident : $value:expr),* $(,)?) => {{
        let mut map = $crate::Args::new();
        $(map.insert(stringify!($name).to_string(), $crate::ArgValue::from($value));)*
        map
    }};
}

/// The kind of value a placeholder expects, used to check that every
/// locale's message declares the same placeholders as the default.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlaceholderKind {
    /// Bare `{name}`: any value renders.
    Simple,
    Number,
    Date,
    Plural,
    Select,
}

impl PlaceholderKind {
    pub fn name(&self) -> &'static str {
        match self {
            PlaceholderKind::Simple => "simple",
            PlaceholderKind::Number => "number",
            PlaceholderKind::Date => "date",
            PlaceholderKind::Plural => "plural",
            PlaceholderKind::Select => "select",
        }
    }

    /// Whether two declarations of one placeholder can coexist across
    /// locales. A bare `{count}` in Japanese may correspond to a plural in
    /// English (Japanese has no plural categories), so `Simple` is
    /// compatible with everything; typed kinds must match each other,
    /// except plural/number which both take a number.
    pub(crate) fn compatible(&self, other: PlaceholderKind) -> bool {
        use PlaceholderKind::*;
        matches!(
            (self, other),
            (Simple, _)
                | (_, Simple)
                | (Number, Number | Plural)
                | (Plural, Number | Plural)
                | (Date, Date)
                | (Select, Select)
        )
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Selector {
    Exact(f64),
    Keyword(String),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Part {
    Text(String),
    Arg(String),
    Number(String, NumberStyle),
    Date(String, bool, DateStyle), // bool: time (vs date)
    Plural {
        name: String,
        ordinal: bool,
        offset: f64,
        branches: Vec<(Selector, Message)>,
    },
    Select {
        name: String,
        branches: Vec<(String, Message)>,
    },
    Pound,
}

/// A parsed message, ready to format repeatedly.
#[derive(Clone, Debug, PartialEq)]
pub struct Message {
    pub(crate) parts: Vec<Part>,
}

impl Message {
    pub fn parse(source: &str, format: MessageFormat) -> Result<Message, MessageParseError> {
        crate::message_parse::parse(source, format)
    }

    /// Every placeholder in the message, including nested branches.
    pub fn placeholders(&self) -> BTreeMap<String, PlaceholderKind> {
        let mut out = BTreeMap::new();
        self.collect_placeholders(&mut out);
        out
    }

    fn collect_placeholders(&self, out: &mut BTreeMap<String, PlaceholderKind>) {
        for part in &self.parts {
            let (name, kind) = match part {
                Part::Text(_) | Part::Pound => continue,
                Part::Arg(name) => (name, PlaceholderKind::Simple),
                Part::Number(name, _) => (name, PlaceholderKind::Number),
                Part::Date(name, _, _) => (name, PlaceholderKind::Date),
                Part::Plural { name, branches, .. } => {
                    for (_, branch) in branches {
                        branch.collect_placeholders(out);
                    }
                    (name, PlaceholderKind::Plural)
                }
                Part::Select { name, branches } => {
                    for (_, branch) in branches {
                        branch.collect_placeholders(out);
                    }
                    (name, PlaceholderKind::Select)
                }
            };
            match out.get(name) {
                Some(existing) if *existing != PlaceholderKind::Simple => {}
                _ => {
                    out.insert(name.clone(), kind);
                }
            }
        }
    }

    pub fn format(
        &self,
        locale: &Locale,
        args: &Args,
        formatter: &dyn LocaleFormatter,
    ) -> Result<String, FormatError> {
        let mut out = String::new();
        self.write(locale, args, formatter, None, &mut out)?;
        Ok(out)
    }

    fn arg<'a>(&self, args: &'a Args, name: &str) -> Result<&'a ArgValue, FormatError> {
        args.get(name).ok_or_else(|| {
            FormatError::new(format!(
                "message argument {name:?} was not supplied; pass it in Args \
                 (declared placeholders: {})",
                self.placeholders()
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            ))
        })
    }

    fn number_arg(&self, args: &Args, name: &str, what: &str) -> Result<f64, FormatError> {
        match self.arg(args, name)? {
            ArgValue::Number(value) => Ok(*value),
            other => Err(FormatError::new(format!(
                "message argument {name:?} is used as {what} but a {} was \
                 supplied; pass ArgValue::Number",
                other.kind_name()
            ))),
        }
    }

    fn write(
        &self,
        locale: &Locale,
        args: &Args,
        formatter: &dyn LocaleFormatter,
        pound: Option<f64>,
        out: &mut String,
    ) -> Result<(), FormatError> {
        for part in &self.parts {
            match part {
                Part::Text(text) => out.push_str(text),
                Part::Pound => {
                    let value = pound.unwrap_or(0.0);
                    out.push_str(&formatter.format_number(locale, value, &NumberStyle::Decimal));
                }
                Part::Arg(name) => match self.arg(args, name)? {
                    ArgValue::Text(text) => out.push_str(text),
                    ArgValue::Number(value) => out.push_str(&formatter.format_number(
                        locale,
                        *value,
                        &NumberStyle::Decimal,
                    )),
                    ArgValue::Bool(value) => out.push_str(if *value { "true" } else { "false" }),
                    ArgValue::Date(value) => out.push_str(&value.to_iso_string()),
                },
                Part::Number(name, style) => {
                    let value = self.number_arg(args, name, "a formatted number")?;
                    out.push_str(&formatter.format_number(locale, value, style));
                }
                Part::Date(name, is_time, style) => match self.arg(args, name)? {
                    ArgValue::Date(value) => {
                        let rendered = if *is_time {
                            formatter.format_time(locale, *value, *style)
                        } else {
                            formatter.format_date(locale, *value, *style)
                        };
                        out.push_str(&rendered);
                    }
                    other => {
                        return Err(FormatError::new(format!(
                            "message argument {name:?} is used as a date/time but \
                             a {} was supplied; pass ArgValue::Date",
                            other.kind_name()
                        )));
                    }
                },
                Part::Plural {
                    name,
                    ordinal,
                    offset,
                    branches,
                } => {
                    let value = self.number_arg(args, name, "a plural selector")?;
                    let shifted = value - offset;
                    let branch = branches
                        .iter()
                        .find(|(selector, _)| {
                            matches!(selector, Selector::Exact(exact) if *exact == value)
                        })
                        .or_else(|| {
                            let keyword =
                                formatter.plural_category(locale, shifted, *ordinal).keyword();
                            branches.iter().find(|(selector, _)| {
                                matches!(selector, Selector::Keyword(k) if k == keyword)
                            })
                        })
                        .or_else(|| {
                            branches.iter().find(|(selector, _)| {
                                matches!(selector, Selector::Keyword(k) if k == "other")
                            })
                        })
                        .expect("parser requires an other branch");
                    branch
                        .1
                        .write(locale, args, formatter, Some(shifted), out)?;
                }
                Part::Select { name, branches } => {
                    let key = match self.arg(args, name)? {
                        ArgValue::Text(text) => text.clone(),
                        ArgValue::Bool(value) => value.to_string(),
                        other => {
                            return Err(FormatError::new(format!(
                                "message argument {name:?} is used as a select \
                                 selector but a {} was supplied; pass \
                                 ArgValue::Text",
                                other.kind_name()
                            )));
                        }
                    };
                    let branch = branches
                        .iter()
                        .find(|(selector, _)| *selector == key)
                        .or_else(|| branches.iter().find(|(selector, _)| selector == "other"))
                        .expect("parser requires an other branch");
                    branch.1.write(locale, args, formatter, pound, out)?;
                }
            }
        }
        Ok(())
    }
}
