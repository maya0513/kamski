///|
/// Resolves a request path. Traversal, dotfiles (except
/// .well-known), and reserved paths are rejected outright, not
/// probed. Candidate order: the path itself, then path/index.html,
/// then path.html.
pub fn StaticResolver::resolve(
  self : StaticResolver,
  request_path : String,
) -> StaticOutcome {
  if !request_path.has_prefix("/") || request_path.contains("\\") {
    return StaticRejected
  }
  let raw_segments = split_char(request_path, '/')
  let segments : Array[String] = []
  for raw in raw_segments {
    if raw.is_empty() {
      continue
    }
    let segment = percent_decode_segment(raw)
    if segment == ".." || segment == "." ||
      segment.contains("/") ||
      segment.any(fn(c) { c.is_control() }) {
      return StaticRejected
    }
    if segment.has_prefix(".") && segment != ".well-known" {
      return StaticRejected
    }
    segments.push(segment)
  }
  if !segments.is_empty() && segments[0] == "_kamski" {
    return StaticRejected
  }
  let path = "/" + segments.join("/")
  let candidates = if path == "/" {
    ["/index.html"]
  } else {
    [path, path + "/index.html", path + ".html"]
  }
  let (candidate, file) = match self.probe(path, candidates) {
    Some(pair) => pair
    None => return StaticNotFound
  }
  let content_type = match file.content_type {
    Some(supplied) =>
      match normalize_content_type(supplied) {
        Some(normalized) => normalized
        None => return StaticRejected
      }
    None => mime_for_path(candidate)
  }
  let headers : Array[(String, String)] = [
    ("content-type", content_type),
    ("x-content-type-options", "nosniff"),
  ]
  if content_type.has_prefix("image/svg+xml") {
    headers.push(("content-security-policy", "sandbox"))
  }
  if hashed_asset_name(candidate) {
    headers.push((
      "cache-control",
      "public, max-age=31536000, immutable",
    ))
  } else if content_type.has_prefix("text/html") {
    headers.push(("cache-control", "no-cache"))
  } else {
    headers.push(("cache-control", "public, max-age=3600"))
  }
  // Header rules in declaration order; detach stops the chain.
  for rule in self.rules {
    let splat_value = match rule_match(rule, path) {
      Some(value) => value
      None => continue
    }
    for name in rule.withdraw {
      headers.retain(fn(header) { header.0 != name })
    }
    for (name, value) in rule.headers {
      let rendered = value.replace(old=":splat", new=splat_value)
      headers.retain(fn(header) { header.0 != name.to_lower() })
      headers.push((name.to_lower(), rendered))
    }
    if rule.detach {
      break
    }
  }
  match
    @core.Response::new(
      status=200,
      headers=@core.Headers::new(headers),
      body=file.bytes,
    ) {
    Ok(response) => StaticServed(response)
    Err(_) => StaticRejected
  }
}

///|
fn rule_match(rule : StaticHeaderRule, path : String) -> String? {
  if rule.pattern.has_suffix("/*") {
    let prefix = rule.pattern[0:rule.pattern.length() - 1].to_owned()
    if path.has_prefix(prefix) {
      Some(path[prefix.length():].to_owned())
    } else {
      None
    }
  } else if rule.pattern == path {
    Some("")
  } else {
    None
  }
}

///|
/// Probes candidates through the bounded cache. An oversize asset
/// is served uncached; the cache evicts oldest entries over its
/// byte cap. A source that raises is a miss, not a crash.
fn StaticResolver::probe(
  self : StaticResolver,
  path : String,
  candidates : Array[String],
) -> (String, StaticFile)? {
  let cache = self.probe_cache.val
  match find_in(cache, fn(entry) { entry.path == path }) {
    Some(entry) =>
      match (entry.candidate, entry.file) {
        (Some(candidate), Some(file)) => return Some((candidate, file))
        _ => return None
      }
    None => ()
  }
  let mut found : (String, StaticFile)? = None
  for candidate in candidates {
    let file = (self.source)(candidate) catch {
      _ => None
    }
    match file {
      Some(file) => {
        found = Some((candidate, file))
        break
      }
      None => ()
    }
  }
  let (candidate, file, bytes) = match found {
    Some((candidate, file)) =>
      (Some(candidate), Some(file), file.bytes.length().to_int64())
    None => (None, None, 0L)
  }
  if bytes <= self.max_asset_bytes {
    cache.push({ path, candidate, bytes, file, })
    let mut total = cache.fold(init=0L, fn(sum, entry) { sum + entry.bytes })
    while total > self.max_cache_bytes && cache.length() > 1 {
      total -= cache[0].bytes
      ignore(cache.remove(0))
    }
  }
  found
}
