//! Path normalization, candidate probing order, and the MIME table
//! for the static-file resolver (spec F-19).

/// Normalize a request path for probing, or refuse it. The result is
/// the decoded absolute path with no empty segments.
pub fn normalize_static_path(path: &str) -> Option<String> {
    normalize_path(path)
}

pub(crate) fn normalize_path(path: &str) -> Option<String> {
    if !path.starts_with('/') || path.contains('\\') {
        return None;
    }
    let mut segments: Vec<String> = Vec::new();
    for raw in path.split('/').skip(1) {
        if raw.is_empty() {
            continue;
        }
        let segment = percent_decode(raw)?;
        if segment == "." || segment == ".." || segment.contains('/') {
            return None;
        }
        if segment.chars().any(char::is_control) {
            return None;
        }
        if segment == "_headers" || segment == "_redirects" {
            return None;
        }
        if segment.starts_with('.') && segment != ".well-known" {
            return None;
        }
        segments.push(segment);
    }
    Some(format!("/{}", segments.join("/")))
}

fn percent_decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = segment.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub(crate) fn candidates(path: &str) -> Vec<String> {
    if path == "/" {
        return vec!["/index.html".to_string()];
    }
    let file = path.rsplit('/').next().unwrap_or(path);
    if file.contains('.') {
        vec![path.to_string()]
    } else {
        vec![
            path.to_string(),
            format!("{path}.html"),
            format!("{path}/index.html"),
        ]
    }
}

pub(crate) fn normalize_content_type(value: &str) -> Option<String> {
    let (essence, params) = match value.split_once(';') {
        Some((essence, params)) => (essence.trim(), Some(params.trim())),
        None => (value.trim(), None),
    };
    let (kind, subtype) = essence.split_once('/')?;
    let token = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "!#$&^_.+-".contains(c))
    };
    if !token(kind) || !token(subtype) {
        return None;
    }
    let essence = essence.to_ascii_lowercase();
    match params {
        Some(params) if !params.is_empty() && !params.chars().any(char::is_control) => {
            Some(format!("{essence}; {params}"))
        }
        _ => Some(essence),
    }
}

/// The extension MIME table (case-insensitive). Text types carry
/// `charset=utf-8`; JSON and binary types do not.
pub fn mime_for_path(path: &str) -> &'static str {
    let file = path.rsplit('/').next().unwrap_or(path);
    let extension = file
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "txt" => "text/plain; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "rss" => "application/rss+xml; charset=utf-8",
        "atom" => "application/atom+xml; charset=utf-8",
        "svg" => "image/svg+xml; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "eot" => "application/vnd.ms-fontobject",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "tar" => "application/x-tar",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "yaml" | "yml" => "application/yaml",
        "toml" => "application/toml",
        _ => "application/octet-stream",
    }
}
