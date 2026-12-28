/// Auth (SPEC A): signed session cookies, CSRF and role
/// requirements, password hashing, reset and change, mail relay,
/// OAuth, and passkeys. Store failure is never dressed as absence
/// or as a 401, and a cookie is issued only after the write that
/// backs it has succeeded (S-11, A-02).

///|
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  @validation.DeclarationError::new(kind~, location~, cause~, fix~)
}

///|
fn trim(text : String) -> String {
  let chars = text.to_array()
  let mut start = 0
  let mut end = chars.length()
  while start < end &&
        (
          chars[start] == ' ' ||
          chars[start] == '\t' ||
          chars[start] == '\r' ||
          chars[start] == '\n'
        ) {
    start += 1
  }
  while end > start &&
        (
          chars[end - 1] == ' ' ||
          chars[end - 1] == '\t' ||
          chars[end - 1] == '\r' ||
          chars[end - 1] == '\n'
        ) {
    end -= 1
  }
  text[start:end].to_owned()
}

///|
fn normalize_email(email : String) -> String {
  trim(email).to_lower()
}

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
fn json_number(value : @json.Json?) -> Double? {
  match value {
    Some(@json.Json::Number(n, ..)) => Some(n)
    _ => None
  }
}

///|
fn obj(pairs : Array[(String, @json.Json)]) -> @json.Json {
  @validation.json_object(pairs)
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn merge_object(
  base : @json.Json,
  extra : Array[(String, @json.Json)],
) -> @json.Json {
  let fields : Map[String, @json.Json] = Map([])
  match base {
    @json.Json::Object(existing) =>
      for key, value in existing {
        fields[key] = @validation.clone_json(value)
      }
    _ => ()
  }
  for (key, value) in extra {
    fields[key] = value
  }
  @json.Json::object(fields)
}

///|
fn percent_encode_component(text : String) -> String {
  let mut encoded = ""
  for byte in @utf8.encode(text) {
    let value = byte.to_int()
    let unreserved = (value >= 65 && value <= 90) ||
      (value >= 97 && value <= 122) ||
      (value >= 48 && value <= 57) ||
      value == 45 ||
      value == 95 ||
      value == 46 ||
      value == 126
    if unreserved {
      encoded += String::from_array([value.unsafe_to_char()])
    } else {
      let hex = "0123456789ABCDEF"
      encoded += "%" +
        hex[value / 16:value / 16 + 1].to_owned() +
        hex[value % 16:value % 16 + 1].to_owned()
    }
  }
  encoded
}

///|
fn form_encode(pairs : Array[(String, String)]) -> String {
  pairs
  .map(fn(pair) {
    percent_encode_component(pair.0) + "=" + percent_encode_component(pair.1)
  })
  .join("&")
}

///|
/// Rate limits are mandatory on credential endpoints (A-21); an
/// empty declaration is a declaration error, not unlimited.
fn require_rate_limits(
  limits : Array[@backend.RateLimitDecl],
  location : String,
) -> Result[Unit, @validation.DeclarationError] {
  if limits.is_empty() {
    Err(
      decl_error(
        "missing_rate_limit", location, "no rate limit is declared for a credential endpoint",
        "declare at least one rate limit; recommended builders exist for each endpoint",
      ),
    )
  } else {
    Ok(())
  }
}

///|
/// The transactional contract (A-18) read against scope: a
/// single-process store whose scope is the process is atomic within
/// the only process there is; a wider scope needs transactional
/// atomicity, and anything less is refused rather than weakened.
fn check_password_store(
  scope : @stores.Scope,
  atomicity : @stores.Atomicity,
  location : String,
) -> Result[Unit, @validation.DeclarationError] {
  match (atomicity, scope) {
    (@stores.Atomicity::Transactional, _) => Ok(())
    (@stores.Atomicity::SingleProcess, @stores.Scope::Process) => Ok(())
    _ =>
      Err(
        decl_error(
          "atomicity_not_satisfied",
          location,
          "store atomicity is \{atomicity.to_string()} at \{scope.to_string()} scope, so reset and change cannot be one atomic step",
          "use a transactional store, or a process-scope store in a single process",
        ),
      )
  }
}
