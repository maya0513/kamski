///|
/// HTTP values (SPEC C-05, C-07). Headers keep arrival order with
/// lowercased names; duplicates are preserved and detectable where
/// they matter (cookie, Origin, Host).
#derive(Eq, Debug)
pub(all) enum Method {
  Get
  Head
  Options
  Post
  Put
  Patch
  Delete
}

///|
pub fn Method::to_string(self : Method) -> String {
  match self {
    Get => "GET"
    Head => "HEAD"
    Options => "OPTIONS"
    Post => "POST"
    Put => "PUT"
    Patch => "PATCH"
    Delete => "DELETE"
  }
}

///|
/// Parses a method name. Unknown strings are a parse error, never a
/// guessed method (SPEC C-07).
pub fn Method::parse(
  text : String,
) -> Result[Method, @validation.DeclarationError] {
  match text {
    "GET" => Ok(Get)
    "HEAD" => Ok(Head)
    "OPTIONS" => Ok(Options)
    "POST" => Ok(Post)
    "PUT" => Ok(Put)
    "PATCH" => Ok(Patch)
    "DELETE" => Ok(Delete)
    _ =>
      Err(
        decl_error(
          "unknown_method",
          "method",
          "\{text} is not a declarable HTTP method",
          "use one of GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE",
        ),
      )
  }
}

///|
#derive(Eq, Debug)
pub struct Headers {
  entries : Array[(String, String)]
}

///|
/// Builds headers, lowercasing names and copying the input so later
/// mutation cannot reach in (SPEC X-03).
pub fn Headers::new(entries : Array[(String, String)]) -> Headers {
  { entries: entries.map(fn(entry) { (entry.0.to_lower(), entry.1) }), }
}

///|
pub fn Headers::empty() -> Headers {
  { entries: [], }
}

///|
/// All entries in arrival order, names lowercased.
pub fn Headers::entries(self : Headers) -> Array[(String, String)] {
  self.entries.copy()
}

///|
/// First value for `name` (case-insensitive), if present.
pub fn Headers::get(self : Headers, name : String) -> String? {
  let wanted = name.to_lower()
  for (entry_name, value) in self.entries {
    if entry_name == wanted {
      return Some(value)
    }
  }
  None
}

///|
/// Every value for `name` in arrival order (SPEC C-05, CV-18).
pub fn Headers::get_all(self : Headers, name : String) -> Array[String] {
  let wanted = name.to_lower()
  let values : Array[String] = []
  for (entry_name, value) in self.entries {
    if entry_name == wanted {
      values.push(value)
    }
  }
  values
}

///|
pub fn Headers::has_duplicates(self : Headers, name : String) -> Bool {
  self.get_all(name).length() > 1
}

///|
pub fn Headers::appended(
  self : Headers,
  name : String,
  value : String,
) -> Headers {
  let entries = self.entries.copy()
  entries.push((name.to_lower(), value))
  { entries, }
}

///|
#derive(Debug)
pub struct Request {
  method : Method
  path : String
  query : String
  headers : Headers
  body : Bytes
}

///|
/// A request value: path without query and not percent-decoded,
/// query without the leading `?` (SPEC C-05).
pub fn Request::new(
  method~ : Method,
  path~ : String,
  query~ : String = "",
  headers~ : Headers = Headers::empty(),
  body~ : Bytes = b"",
) -> Result[Request, @validation.DeclarationError] {
  if !path.has_prefix("/") {
    return Err(
      decl_error(
        "invalid_request",
        "request path",
        "path \{path} does not start with /",
        "pass an absolute path without the query string",
      ),
    )
  }
  if path.contains("?") {
    return Err(
      decl_error(
        "invalid_request",
        "request path",
        "path \{path} contains a query string",
        "pass the query separately, without the leading ?",
      ),
    )
  }
  if query.has_prefix("?") {
    return Err(
      decl_error(
        "invalid_request", "request query", "query starts with ?", "pass the query without the leading ?",
      ),
    )
  }
  Ok({ method, path, query, headers, body, })
}

///|
#derive(Debug)
pub struct Response {
  status : Int32
  headers : Headers
  body : Bytes
}

///|
pub fn Response::new(
  status~ : Int32,
  headers~ : Headers = Headers::empty(),
  body~ : Bytes = b"",
) -> Result[Response, @validation.DeclarationError] {
  if status < 100 || status > 599 {
    return Err(
      decl_error(
        "invalid_response",
        "response status",
        "status \{status} is not an HTTP status code",
        "use a status between 100 and 599",
      ),
    )
  }
  Ok({ status, headers, body, })
}

///|
/// A JSON response body with content-type application/json.
pub fn Response::json(status : Int32, value : @json.Json) -> Response {
  {
    status,
    headers: Headers::new([("content-type", "application/json")]),
    body: @utf8.encode(value.stringify()),
  }
}

///|
/// The unified error body `{"error": code}` (SPEC C-05).
pub fn Response::error_json(status : Int32, code : String) -> Response {
  Response::json(
    status,
    @validation.json_object([("error", @json.Json::string(code))]),
  )
}

///|
pub fn Response::body_text(self : Response) -> String {
  @utf8.decode(self.body[:]) catch {
    _ => ""
  }
}
