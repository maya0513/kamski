//! RSS 2.0 and Atom feed rendering (spec F-13, Q-20: rendering is core,
//! writing the file is the embedding layer's job).
//!
//! Dates are RFC 3339 strings (`2026-12-28T15:00:00+09:00`); RSS output
//! converts them to RFC 822 GMT as the format requires. Links must be
//! absolute http(s) URLs — a feed has no origin to resolve against, and
//! the site origin is never guessed from a request.

use crate::error::{ContentError, Result};

#[derive(Clone, Debug, Default)]
pub struct Feed {
    pub title: String,
    /// Absolute http(s) URL of the site/feed home.
    pub link: String,
    pub description: Option<String>,
    pub language: Option<String>,
    /// RFC 3339; Atom `<updated>` / RSS `<lastBuildDate>`.
    pub updated: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct FeedItem {
    pub title: String,
    /// Absolute http(s) URL of the item.
    pub link: String,
    pub description: Option<String>,
    /// RFC 3339 publication date.
    pub published: Option<String>,
    /// Stable id; defaults to the link.
    pub id: Option<String>,
}

/// Feed paths are absolute `.xml` paths (spec F-13).
pub fn validate_feed_path(path: &str) -> Result<()> {
    if path.starts_with('/')
        && path.ends_with(".xml")
        && path.len() > ".xml".len() + 1
        && !path.contains(['\\', '?', '#'])
        && !path.split('/').any(|segment| segment == "..")
        && path.chars().all(|c| !c.is_control() && !c.is_whitespace())
    {
        Ok(())
    } else {
        Err(ContentError::declaration(format!(
            "feed path {path:?} is not an absolute .xml path; declare something \
             like \"/feed.xml\""
        )))
    }
}

pub fn render_rss(feed: &Feed, items: &[FeedItem]) -> Result<String> {
    validate_feed(feed, items)?;
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rss version=\"2.0\">\n<channel>\n",
    );
    push_element(&mut out, "title", &feed.title);
    push_element(&mut out, "link", &feed.link);
    if let Some(description) = &feed.description {
        push_element(&mut out, "description", description);
    }
    if let Some(language) = &feed.language {
        push_element(&mut out, "language", language);
    }
    if let Some(updated) = &feed.updated {
        push_element(&mut out, "lastBuildDate", &rfc822(updated)?);
    }
    for item in items {
        out.push_str("<item>\n");
        push_element(&mut out, "title", &item.title);
        push_element(&mut out, "link", &item.link);
        push_element(&mut out, "guid", item.id.as_deref().unwrap_or(&item.link));
        if let Some(description) = &item.description {
            push_element(&mut out, "description", description);
        }
        if let Some(published) = &item.published {
            push_element(&mut out, "pubDate", &rfc822(published)?);
        }
        out.push_str("</item>\n");
    }
    out.push_str("</channel>\n</rss>\n");
    Ok(out)
}

pub fn render_atom(feed: &Feed, items: &[FeedItem]) -> Result<String> {
    validate_feed(feed, items)?;
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <feed xmlns=\"http://www.w3.org/2005/Atom\">\n",
    );
    push_element(&mut out, "title", &feed.title);
    out.push_str(&format!("<link href=\"{}\"/>\n", escape_attr(&feed.link)));
    push_element(&mut out, "id", &feed.link);
    if let Some(updated) = &feed.updated {
        parse_rfc3339(updated)?;
        push_element(&mut out, "updated", updated);
    }
    if let Some(description) = &feed.description {
        push_element(&mut out, "subtitle", description);
    }
    for item in items {
        out.push_str("<entry>\n");
        push_element(&mut out, "title", &item.title);
        out.push_str(&format!("<link href=\"{}\"/>\n", escape_attr(&item.link)));
        push_element(&mut out, "id", item.id.as_deref().unwrap_or(&item.link));
        if let Some(published) = &item.published {
            parse_rfc3339(published)?;
            push_element(&mut out, "published", published);
            push_element(&mut out, "updated", published);
        }
        if let Some(description) = &item.description {
            push_element(&mut out, "summary", description);
        }
        out.push_str("</entry>\n");
    }
    out.push_str("</feed>\n");
    Ok(out)
}

fn validate_feed(feed: &Feed, items: &[FeedItem]) -> Result<()> {
    if feed.title.trim().is_empty() {
        return Err(ContentError::declaration(
            "feed title is empty; declare a non-empty title",
        ));
    }
    validate_link("feed link", &feed.link)?;
    if let Some(updated) = &feed.updated {
        parse_rfc3339(updated)?;
    }
    for item in items {
        if item.title.trim().is_empty() {
            return Err(ContentError::declaration(format!(
                "feed item {:?} has an empty title; give every item a title",
                item.link
            )));
        }
        validate_link("feed item link", &item.link)?;
        if let Some(published) = &item.published {
            parse_rfc3339(published)?;
        }
    }
    Ok(())
}

fn validate_link(what: &str, link: &str) -> Result<()> {
    let rest = link
        .strip_prefix("https://")
        .or_else(|| link.strip_prefix("http://"));
    let host_ok = rest.is_some_and(|rest| {
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        !host.is_empty()
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | ':' | '[' | ']'))
    });
    if host_ok && link.chars().all(|c| !c.is_control() && !c.is_whitespace()) {
        Ok(())
    } else {
        Err(ContentError::declaration(format!(
            "{what} {link:?} is not an absolute http(s) URL; feeds need full URLs \
             such as \"https://example.com/articles/hello\" — resolve paths \
             against the declared site origin first"
        )))
    }
}

fn push_element(out: &mut String, name: &str, text: &str) {
    out.push_str(&format!("<{name}>{}</{name}>\n", escape_text(text)));
}

/// XML text escaping; forbidden control characters are removed first
/// (spec F-07).
fn escape_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c if is_xml_char(c) => out.push(c),
            _ => {}
        }
    }
    out
}

fn escape_attr(text: &str) -> String {
    escape_text(text).replace('"', "&quot;")
}

fn is_xml_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r') || (c >= '\u{20}' && c != '\u{fffe}' && c != '\u{ffff}')
}

struct DateTime {
    year: i64,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
    offset_minutes: i64,
}

/// Strict RFC 3339: `YYYY-MM-DDTHH:MM:SS(.fraction)?(Z|±HH:MM)`.
fn parse_rfc3339(text: &str) -> Result<DateTime> {
    let bad = || {
        ContentError::content(format!(
            "feed date {text:?} is not an RFC 3339 timestamp; write it like \
             \"2026-12-28T15:00:00+09:00\""
        ))
    };
    let bytes = text.as_bytes();
    let digit = |index: usize| -> Result<u32> {
        bytes
            .get(index)
            .filter(|b| b.is_ascii_digit())
            .map(|b| u32::from(b - b'0'))
            .ok_or_else(bad)
    };
    let two = |index: usize| -> Result<u32> { Ok(digit(index)? * 10 + digit(index + 1)?) };
    if bytes.len() < 20
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || (bytes[10] != b'T' && bytes[10] != b't')
        || bytes[13] != b':'
        || bytes[16] != b':'
    {
        return Err(bad());
    }
    let year = i64::from(two(0)? * 100 + two(2)?);
    let (month, day) = (two(5)?, two(8)?);
    let (hour, minute, second) = (two(11)?, two(14)?, two(17)?);
    let mut index = 19;
    if bytes.get(index) == Some(&b'.') {
        index += 1;
        let start = index;
        while bytes.get(index).is_some_and(u8::is_ascii_digit) {
            index += 1;
        }
        if index == start {
            return Err(bad());
        }
    }
    let offset_minutes = match bytes.get(index) {
        Some(b'Z' | b'z') if index + 1 == bytes.len() => 0,
        Some(sign @ (b'+' | b'-')) if index + 6 == bytes.len() && bytes[index + 3] == b':' => {
            let hours = i64::from(two(index + 1)?);
            let minutes = i64::from(two(index + 4)?);
            if hours > 23 || minutes > 59 {
                return Err(bad());
            }
            let total = hours * 60 + minutes;
            if *sign == b'-' { -total } else { total }
        }
        _ => return Err(bad()),
    };
    if !(1..=12).contains(&month)
        || day == 0
        || day > days_in_month(year, month)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return Err(bad());
    }
    Ok(DateTime {
        year,
        month,
        day,
        hour,
        minute,
        second: second.min(59),
        offset_minutes,
    })
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        _ => 0,
    }
}

/// RFC 3339 → RFC 822 GMT (`Mon, 28 Dec 2026 06:00:00 GMT`) for RSS.
fn rfc822(text: &str) -> Result<String> {
    let parsed = parse_rfc3339(text)?;
    let days = days_from_civil(parsed.year, parsed.month, parsed.day);
    let minutes = i64::from(parsed.hour) * 60 + i64::from(parsed.minute) - parsed.offset_minutes;
    let days = days + minutes.div_euclid(24 * 60);
    let minutes = minutes.rem_euclid(24 * 60);
    let (year, month, day) = civil_from_days(days);
    // 1970-01-01 (day 0) was a Thursday.
    let weekday = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][days.rem_euclid(7) as usize];
    let month_name = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ][(month - 1) as usize];
    Ok(format!(
        "{weekday}, {day:02} {month_name} {year:04} {:02}:{:02}:{:02} GMT",
        minutes / 60,
        minutes % 60,
        parsed.second
    ))
}

/// Howard Hinnant's civil-date algorithms, days since 1970-01-01.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_prime = i64::from(if month > 2 { month - 3 } else { month + 9 });
    let day_of_year = (153 * month_prime + 2) / 5 + i64::from(day) - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146097 + day_of_era - 719468
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let days = days + 719468;
    let era = days.div_euclid(146097);
    let day_of_era = days - era * 146097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * month_prime + 2) / 5 + 1) as u32;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    } as u32;
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}
