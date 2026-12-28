//! The `dictionary!` macro: typed message accessors over a [`Catalog`].
//!
//! ```ignore
//! kamski_i18n::dictionary! {
//!     pub Messages;
//!     default: en;
//!     messages {
//!         hello(name: Text) {
//!             en: "Hello {name}",
//!             ja: "こんにちは {name}",
//!         }
//!         items(count: Number) {
//!             en: "{count, plural, one {# item} other {# items}}",
//!             ja: "{count} 件",
//!         }
//!     }
//! }
//! let messages = Messages::new()?;
//! let text = messages.hello(&locale, "Maya")?;
//! ```
//!
//! Argument kinds are `Text` (`&str`), `Number` (`f64`), `Integer`
//! (`i64`), `Bool` (`bool`), and `Date` (`DateTime`). Locale names use
//! underscores for hyphens (`ja_JP`). Optional header lines, in order:
//! `format: simple;` and `missing: fallback;`. A method may rename its
//! key: `nav_home as "nav.home"() { ... }`. Construction runs the full
//! catalog check, so placeholder disagreement across locales is a
//! startup error naming the key.

#[doc(hidden)]
#[macro_export]
macro_rules! __kamski_dict_arg_type {
    (Text) => {
        &str
    };
    (Number) => {
        f64
    };
    (Integer) => {
        i64
    };
    (Bool) => {
        bool
    };
    (Date) => {
        $crate::DateTime
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! __kamski_dict_arg_value {
    (Text, $value:ident) => {
        $crate::ArgValue::Text($value.to_string())
    };
    (Number, $value:ident) => {
        $crate::ArgValue::Number($value)
    };
    (Integer, $value:ident) => {
        $crate::ArgValue::Number($value as f64)
    };
    (Bool, $value:ident) => {
        $crate::ArgValue::Bool($value)
    };
    (Date, $value:ident) => {
        $crate::ArgValue::Date($value)
    };
}

#[macro_export]
macro_rules! dictionary {
    (
        $vis:vis $name:ident;
        default: $default:ident;
        messages { $($body:tt)* }
    ) => {
        $crate::dictionary!(@build $vis $name, $default,
            $crate::MessageFormat::Icu,
            $crate::MissingTranslation::Error,
            $($body)*);
    };
    (
        $vis:vis $name:ident;
        default: $default:ident;
        format: simple;
        messages { $($body:tt)* }
    ) => {
        $crate::dictionary!(@build $vis $name, $default,
            $crate::MessageFormat::Simple,
            $crate::MissingTranslation::Error,
            $($body)*);
    };
    (
        $vis:vis $name:ident;
        default: $default:ident;
        missing: fallback;
        messages { $($body:tt)* }
    ) => {
        $crate::dictionary!(@build $vis $name, $default,
            $crate::MessageFormat::Icu,
            $crate::MissingTranslation::FallbackToDefault,
            $($body)*);
    };
    (
        $vis:vis $name:ident;
        default: $default:ident;
        format: simple;
        missing: fallback;
        messages { $($body:tt)* }
    ) => {
        $crate::dictionary!(@build $vis $name, $default,
            $crate::MessageFormat::Simple,
            $crate::MissingTranslation::FallbackToDefault,
            $($body)*);
    };
    (@build $vis:vis $name:ident, $default:ident, $format:expr, $missing:expr,
        $(
            $method:ident $(as $key:literal)? ( $($arg:ident : $kind:ident),* $(,)? )
            { $($locale:ident : $message:literal),+ $(,)? }
        )*
    ) => {
        $vis struct $name {
            catalog: $crate::Catalog,
        }

        impl $name {
            $vis fn new() -> ::std::result::Result<$name, $crate::DeclarationError> {
                let default = $crate::Locale::parse(
                    &stringify!($default).replace('_', "-"),
                )?;
                let mut by_locale: ::std::collections::BTreeMap<
                    ::std::string::String,
                    $crate::Dictionary,
                > = ::std::collections::BTreeMap::new();
                $(
                    {
                        let key = $crate::dictionary!(@key $method $(as $key)?);
                        $(
                            by_locale
                                .entry(stringify!($locale).replace('_', "-"))
                                .or_default()
                                .insert(key.clone(), $message.to_string());
                        )+
                    }
                )*
                let mut builder = $crate::Catalog::builder(default)
                    .message_format($format)
                    .missing_translation($missing);
                for (locale, dictionary) in by_locale {
                    builder = builder
                        .add_dictionary($crate::Locale::parse(&locale)?, dictionary);
                }
                Ok($name { catalog: builder.build()? })
            }

            $vis fn catalog(&self) -> &$crate::Catalog {
                &self.catalog
            }

            $(
                $vis fn $method(
                    &self,
                    locale: &$crate::Locale,
                    $($arg: $crate::__kamski_dict_arg_type!($kind)),*
                ) -> ::std::result::Result<::std::string::String, $crate::FormatError> {
                    let mut args = $crate::Args::new();
                    $(args.insert(
                        stringify!($arg).to_string(),
                        $crate::__kamski_dict_arg_value!($kind, $arg),
                    );)*
                    self.catalog.t(
                        locale,
                        &$crate::dictionary!(@key $method $(as $key)?),
                        &args,
                    )
                }
            )*
        }
    };
    (@key $method:ident) => { stringify!($method).to_string() };
    (@key $method:ident as $key:literal) => { $key.to_string() };
}
