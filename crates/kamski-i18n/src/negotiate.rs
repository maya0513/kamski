use crate::locale::Locale;

/// One `Accept-Language` entry. `range: None` is the `*` wildcard.
#[derive(Clone, Debug, PartialEq)]
pub struct LanguageRange {
    pub range: Option<Locale>,
    pub quality: f32,
}

/// Parse an `Accept-Language` header value. Client input is untrusted, so
/// malformed entries (bad tag, bad or out-of-range `q`) are skipped rather
/// than failing the request. Entries keep header order; negotiation sorts
/// by quality.
pub fn parse_accept_language(header: &str) -> Vec<LanguageRange> {
    let mut ranges = Vec::new();
    for entry in header.split(',') {
        let mut parts = entry.split(';');
        let tag = parts.next().unwrap_or("").trim();
        if tag.is_empty() {
            continue;
        }
        let mut quality = 1.0f32;
        let mut valid = true;
        for parameter in parts {
            let parameter = parameter.trim();
            if let Some(value) = parameter.strip_prefix("q=") {
                match value.trim().parse::<f32>() {
                    Ok(q) if (0.0..=1.0).contains(&q) => quality = q,
                    _ => valid = false,
                }
            }
            // Unknown parameters are ignored, per HTTP list rules.
        }
        if !valid {
            continue;
        }
        if tag == "*" {
            ranges.push(LanguageRange {
                range: None,
                quality,
            });
        } else if let Ok(locale) = Locale::parse(tag) {
            ranges.push(LanguageRange {
                range: Some(locale),
                quality,
            });
        }
    }
    ranges
}

/// Choose the best declared locale for an `Accept-Language` header
/// (RFC 4647 lookup): ranges are tried in quality order (header order
/// breaks ties), each range truncating through its fallback chain; a range
/// that is an ancestor of a declared locale (`ja` for declared `ja-JP`)
/// matches that locale. `q=0` ranges exclude their exact tag. The wildcard
/// picks the default unless excluded, else the first declared locale not
/// excluded. With no match at all the default is returned, even if the
/// client excluded it: some locale must render the page.
pub fn negotiate(header: Option<&str>, available: &[Locale], default: &Locale) -> Locale {
    let Some(header) = header else {
        return default.clone();
    };
    let mut ranges = parse_accept_language(header);
    // Stable sort: header order breaks quality ties.
    ranges.sort_by(|a, b| b.quality.total_cmp(&a.quality));
    let excluded: Vec<&Locale> = ranges
        .iter()
        .filter(|r| r.quality == 0.0)
        .filter_map(|r| r.range.as_ref())
        .collect();
    let is_excluded = |locale: &Locale| excluded.contains(&locale);

    for range in ranges.iter().filter(|r| r.quality > 0.0) {
        match &range.range {
            None => {
                if available.contains(default) && !is_excluded(default) {
                    return default.clone();
                }
                if let Some(locale) = available.iter().find(|l| !is_excluded(l)) {
                    return locale.clone();
                }
            }
            Some(wanted) => {
                for ancestor in wanted.fallback_chain() {
                    if let Some(locale) = available
                        .iter()
                        .find(|l| *l == &ancestor && !is_excluded(l))
                    {
                        return locale.clone();
                    }
                }
                // Ancestor range: "ja" matches declared "ja-JP".
                if let Some(locale) = available
                    .iter()
                    .find(|l| l.falls_back_to(wanted) && !is_excluded(l))
                {
                    return locale.clone();
                }
            }
        }
    }
    default.clone()
}
