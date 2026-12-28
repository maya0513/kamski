/// Endpoint declaration values (B-01). One declaration carries
/// method, path, input, output, auth, status, declared errors,
/// response headers, rate limits, idempotency, webhook, and CORS;
/// every consumer (dispatch, OpenAPI, introspection, generated
/// clients) reads this same value. Output and auth are required
/// arguments: there is no implicit public endpoint and no implicit
/// output shape (B-04).

///|
#derive(Eq, Debug)
pub(all) enum BodyKind {
  NoBody
  JsonBody
  FormBody
  MultipartBody
  TextBody
}

///|
pub fn BodyKind::to_string(self : BodyKind) -> String {
  match self {
    NoBody => "none"
    JsonBody => "json"
    FormBody => "form"
    MultipartBody => "multipart"
    TextBody => "text"
  }
}

///|
pub(all) struct InputDecl {
  params : @validation.Schema?
  query : @validation.Schema?
  headers : @validation.Schema?
  body_kind : BodyKind
  body : @validation.Schema?
}

///|
pub fn no_input(
  params~ : @validation.Schema? = None,
  query~ : @validation.Schema? = None,
  headers~ : @validation.Schema? = None,
) -> InputDecl {
  { params, query, headers, body_kind: NoBody, body: None, }
}

///|
pub fn json_input(
  body : @validation.Schema,
  params~ : @validation.Schema? = None,
  query~ : @validation.Schema? = None,
  headers~ : @validation.Schema? = None,
) -> InputDecl {
  { params, query, headers, body_kind: JsonBody, body: Some(body), }
}

///|
pub fn form_input(
  body : @validation.Schema,
  params~ : @validation.Schema? = None,
  query~ : @validation.Schema? = None,
  headers~ : @validation.Schema? = None,
) -> InputDecl {
  { params, query, headers, body_kind: FormBody, body: Some(body), }
}

///|
pub fn multipart_input(
  body : @validation.Schema,
  params~ : @validation.Schema? = None,
  query~ : @validation.Schema? = None,
  headers~ : @validation.Schema? = None,
) -> InputDecl {
  { params, query, headers, body_kind: MultipartBody, body: Some(body), }
}

///|
pub fn text_input(
  body : @validation.Schema,
  params~ : @validation.Schema? = None,
  query~ : @validation.Schema? = None,
  headers~ : @validation.Schema? = None,
) -> InputDecl {
  { params, query, headers, body_kind: TextBody, body: Some(body), }
}

///|
pub(all) enum OutputDecl {
  JsonOutput(@validation.Schema)
  NoContentOutput
  RawOutput(String)
  CsvOutput(Array[String])
  SseOutput(Array[(String, @validation.Schema)])
  SocketOutput(@validation.Schema)
  RedirectOutput
}

///|
pub fn OutputDecl::kind_name(self : OutputDecl) -> String {
  match self {
    JsonOutput(_) => "json"
    NoContentOutput => "no_content"
    RawOutput(_) => "raw"
    CsvOutput(_) => "csv"
    SseOutput(_) => "sse"
    SocketOutput(_) => "socket"
    RedirectOutput => "redirect"
  }
}

///|
pub(all) struct HeaderDecl {
  name : String
  schema : @validation.Schema
  required : Bool
}

///|
pub fn header_decl(
  name : String,
  schema : @validation.Schema,
  required~ : Bool = true,
) -> HeaderDecl {
  { name, schema, required, }
}

///|
pub(all) struct DeclaredError {
  status : Int32
  schema : @validation.Schema
  headers : Array[HeaderDecl]
}

///|
pub fn declared_error(
  status : Int32,
  schema : @validation.Schema,
  headers~ : Array[HeaderDecl] = [],
) -> DeclaredError {
  { status, schema, headers: headers.copy(), }
}

///|
/// What a requirement resolution hands the handler: a JSON value
/// plus any cookies the resolution itself set (sliding renewal).
/// Cookies travel with failures too, so a renewed session is not
/// lost when a later requirement rejects (B-46).
pub(all) struct RequirementOutcome {
  value : @json.Json
  set_cookies : Array[String]
}

///|
pub fn requirement_outcome(
  value : @json.Json,
  set_cookies~ : Array[String] = [],
) -> RequirementOutcome {
  { value, set_cookies: set_cookies.copy(), }
}

///|
pub(all) struct RequirementFailure {
  status : Int32
  code : String
  set_cookies : Array[String]
}

///|
pub fn requirement_failure(
  status : Int32,
  code : String,
  set_cookies~ : Array[String] = [],
) -> RequirementFailure {
  { status, code, set_cookies: set_cookies.copy(), }
}

///|
pub(all) struct RequirementContext {
  request : @core.Request
  now_ms : Int64
  resolved : @core.Resolved[@json.Json]
  client_ip : String?
}

///|
/// A requirement declaration (core) plus its async resolution.
/// `store_scopes` declares, beside the endpoint, the scope of every
/// store the resolution depends on, so a multi-process transport can
/// reject a process-scoped session store at registration (B-50).
pub struct RequirementRunner {
  declaration : @core.Requirement
  resolve : async (RequirementContext) -> Result[
    RequirementOutcome,
    RequirementFailure,
  ]
  store_scopes : Array[(String, @stores.Scope)]
}

///|
pub fn requirement_runner(
  declaration : @core.Requirement,
  resolve : async (RequirementContext) -> Result[
    RequirementOutcome,
    RequirementFailure,
  ],
  store_scopes~ : Array[(String, @stores.Scope)] = [],
) -> RequirementRunner {
  { declaration, resolve, store_scopes: store_scopes.copy(), }
}

///|
pub fn RequirementRunner::declaration(
  self : RequirementRunner,
) -> @core.Requirement {
  self.declaration
}

///|
pub(all) enum AuthDecl {
  Public
  Requirements(Array[RequirementRunner])
}

///|
pub(all) struct HandlerContext {
  request : @core.Request
  params : @json.Json
  query : @json.Json
  headers : @json.Json
  body : @json.Json
  raw_body : Bytes
  resolved : @core.Resolved[@json.Json]
  now_ms : Int64
  client_ip : String?
  request_id : String?
}

///|
pub(all) struct SseEvent {
  name : String
  data : @json.Json
  id : String?
  retry_ms : Int64?
}

///|
pub fn sse_event(
  name : String,
  data : @json.Json,
  id~ : String? = None,
  retry_ms~ : Int64? = None,
) -> SseEvent {
  { name, data, id, retry_ms, }
}

///|
pub(all) enum HandlerResult {
  JsonResult(@json.Json)
  DeclaredErrorResult(Int32, @json.Json)
  NoContentResult
  RawResult(Bytes)
  CsvResult(Array[Array[String]])
  SseResult(Array[SseEvent])
  SocketResult
  RedirectResult(String)
}

///|
pub(all) struct HandlerResponse {
  result : HandlerResult
  headers : Array[(String, String)]
  set_cookies : Array[String]
}

///|
fn handler_response(result : HandlerResult) -> HandlerResponse {
  { result, headers: [], set_cookies: [], }
}

///|
pub fn json_response(value : @json.Json) -> HandlerResponse {
  handler_response(JsonResult(value))
}

///|
pub fn declared_error_response(
  status : Int32,
  value : @json.Json,
) -> HandlerResponse {
  handler_response(DeclaredErrorResult(status, value))
}

///|
pub fn no_content_response() -> HandlerResponse {
  handler_response(NoContentResult)
}

///|
pub fn raw_response(body : Bytes) -> HandlerResponse {
  handler_response(RawResult(body))
}

///|
pub fn csv_response(rows : Array[Array[String]]) -> HandlerResponse {
  handler_response(CsvResult(rows))
}

///|
pub fn sse_response(events : Array[SseEvent]) -> HandlerResponse {
  handler_response(SseResult(events))
}

///|
pub fn socket_response() -> HandlerResponse {
  handler_response(SocketResult)
}

///|
pub fn redirect_response(location : String) -> HandlerResponse {
  handler_response(RedirectResult(location))
}

///|
pub fn HandlerResponse::with_header(
  self : HandlerResponse,
  name : String,
  value : String,
) -> HandlerResponse {
  let headers = self.headers.copy()
  headers.push((name.to_lower(), value))
  { ..self, headers, }
}

///|
pub fn HandlerResponse::with_cookie(
  self : HandlerResponse,
  cookie : String,
) -> HandlerResponse {
  let set_cookies = self.set_cookies.copy()
  set_cookies.push(cookie)
  { ..self, set_cookies, }
}

///|
pub fn HandlerResponse::with_cookies(
  self : HandlerResponse,
  cookies : Array[String],
) -> HandlerResponse {
  let set_cookies = self.set_cookies.copy()
  for cookie in cookies {
    set_cookies.push(cookie)
  }
  { ..self, set_cookies, }
}

///|
/// The error a handler raises to fail the request on purpose.
/// Dispatch contains it as a 500 with an onError report and no
/// detail in the body (B-12). A JS exception thrown through FFI is
/// not catchable in MoonBit and belongs to the transport boundary.
pub suberror HandlerError {
  HandlerFailed(String)
}

///|
/// Raises HandlerFailed; the handler-side spelling of failing the
/// request on purpose.
pub fn fail_handler(message : String) -> HandlerResponse raise {
  raise HandlerFailed(message)
}

///|
/// Raises HandlerFailed from a callback that must return another
/// type (webhook verify, hooks).
pub fn[T] raise_failure(message : String) -> T raise {
  raise HandlerFailed(message)
}
