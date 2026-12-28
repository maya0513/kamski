# kamski-i18n

Internationalization for kamski (SPEC I-01..I-06): locale tags,
catalog construction checks, an ICU MessageFormat subset, the
formatter seam, Accept-Language negotiation, and localized paths
with hreflang alternates.

The default locale's dictionary is canonical. Other locales must
carry the same keys and placeholder kinds, or declare a fallback
ancestor they partially override; construction lists every problem
at once. Number, date/time, and plural rules for en and ja are
built in (date/time rendering is UTC). Any other locale needs a
declared custom formatter, or construction fails — a locale is
never formatted with another locale's rules.

Negotiation follows RFC 4647 lookup over the declared locales:
invalid entries are skipped, `q=0` excludes exactly that tag, an
ancestor range matches a declared descendant, and when nothing
matches the default locale renders even if it was excluded.

Localized paths prefix non-default locales by default; splitting a
prefix matches only the canonical declared form. Hreflang
alternates are absolute URLs from the shared core `SiteOrigin`.
