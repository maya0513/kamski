/// Testing harness (B-45): a cookie-jar test client over dispatch
/// and a jobs harness that refuses to substitute a different queue
/// for the declared transport.

///|
pub suberror TestHarnessError {
  TestHarnessFailed(String)
}

///|
struct JarCookie {
  name : String
  value : String
  path : String
}

///|
pub struct TestClient {
  router : Router
  jar : Ref[Array[JarCookie]]
  client_ip : String?
  now_ms : Ref[Int64]
}

///|
pub fn test_client(
  router : Router,
  client_ip~ : String? = None,
  now_ms~ : Int64 = 0L,
) -> TestClient {
  { router, jar: { val: [], }, client_ip, now_ms: { val: now_ms, }, }
}

///|
pub fn TestClient::set_now(self : TestClient, now_ms : Int64) -> Unit {
  self.now_ms.val = now_ms
}

///|
pub fn TestClient::advance(self : TestClient, delta_ms : Int64) -> Unit {
  self.now_ms.val += delta_ms
}

///|
fn cookie_path_for(request_path : String, declared : String?) -> String {
  match declared {
    Some(path) if path.has_prefix("/") => path
    _ => {
      // RFC 6265 default path: the request path's directory.
      let mut last_slash = -1
      for i, c in request_path.to_array() {
        if c == '/' {
          last_slash = i
        }
      }
      if last_slash <= 0 {
        "/"
      } else {
        request_path[0:last_slash].to_owned()
      }
    }
  }
}

///|
fn path_under(path : String, cookie_path : String) -> Bool {
  if path == cookie_path {
    true
  } else if cookie_path.has_suffix("/") {
    path.has_prefix(cookie_path)
  } else {
    path.has_prefix(cookie_path + "/")
  }
}

///|
/// Sends one request through dispatch. Only relative URLs: an
/// absolute or protocol-relative URL is a harness error, because
/// the jar's origin rules would otherwise be fiction. The jar
/// stores cookies by name and path, drops them on a clearing
/// cookie, and sends them under their path. Secure, Domain, and
/// expiry beyond Max-Age=0 are not modeled (B-45).
pub async fn TestClient::request(
  self : TestClient,
  method~ : @core.Method,
  path~ : String,
  headers~ : Array[(String, String)] = [],
  body~ : Bytes = b"",
  query~ : String = "",
) -> @core.Response {
  let (request_path, request_query) = match path.find("?") {
    Some(at) => (path[0:at].to_owned(), path[at + 1:].to_owned())
    None => (path, query)
  }
  if !request_path.has_prefix("/") ||
    request_path.has_prefix("//") ||
    request_path.contains("://") {
    raise TestHarnessFailed("test client takes relative URLs only, got \{path}")
  }
  let entries = headers.copy()
  let sent : Array[String] = []
  for cookie in self.jar.val {
    if path_under(request_path, cookie.path) {
      sent.push(cookie.name + "=" + cookie.value)
    }
  }
  if !sent.is_empty() &&
    !entries.any(fn(entry) { entry.0.to_lower() == "cookie" }) {
    entries.push(("cookie", sent.join("; ")))
  }
  let request = match
    @core.Request::new(
      method~,
      path=request_path,
      query=request_query,
      headers=@core.Headers::new(entries),
      body~,
    ) {
    Ok(request) => request
    Err(error) => raise TestHarnessFailed(error.message())
  }
  let response = self.router.dispatch(
    request,
    dispatch_context(now_ms=self.now_ms.val, client_ip=self.client_ip),
  )
  for set_cookie in response.headers.get_all("set-cookie") {
    let parts = split_char(set_cookie, ';')
    let first = trim(parts[0])
    match first.find("=") {
      Some(at) => {
        let name = trim(first[0:at].to_owned())
        let value = trim(first[at + 1:].to_owned())
        let mut declared_path : String? = None
        let mut clearing = value.is_empty()
        for i in 1..<parts.length() {
          let attribute = trim(parts[i])
          let lowered = attribute.to_lower()
          if lowered.has_prefix("path=") {
            declared_path = Some(attribute[5:].to_owned())
          } else if lowered == "max-age=0" {
            clearing = true
          }
        }
        let cookie_path = cookie_path_for(request_path, declared_path)
        self.jar.val = self.jar.val.filter(fn(cookie) {
          !(cookie.name == name && cookie.path == cookie_path)
        })
        if !clearing {
          self.jar.val.push({ name, value, path: cookie_path, })
        }
      }
      None => ()
    }
  }
  response
}

///|
pub async fn TestClient::get(
  self : TestClient,
  path : String,
  headers~ : Array[(String, String)] = [],
) -> @core.Response {
  self.request(method=@core.Method::Get, path~, headers~)
}

///|
pub async fn TestClient::post_json(
  self : TestClient,
  path : String,
  body : @json.Json,
  headers~ : Array[(String, String)] = [],
) -> @core.Response {
  let entries = headers.copy()
  if !entries.any(fn(entry) { entry.0.to_lower() == "content-type" }) {
    entries.push(("content-type", "application/json"))
  }
  self.request(
    method=@core.Method::Post,
    path~,
    headers=entries,
    body=@utf8.encode(body.stringify()),
  )
}

///|
pub fn TestClient::cookie_value(self : TestClient, name : String) -> String? {
  match find_in(self.jar.val, fn(cookie) { cookie.name == name }) {
    Some(cookie) => Some(cookie.value)
    None => None
  }
}

///|
pub(all) enum JobsHarnessMode {
  MemoryHarness
  DeclaredHarness
}

///|
pub struct JobsHarness {
  queue : JobQueue
  mode : JobsHarnessMode
}

///|
/// Wraps a queue for tests. The mode is explicit: a memory harness
/// over a non-memory declaration is refused instead of silently
/// substituting a memory queue (B-45).
pub fn jobs_harness(
  queue : JobQueue,
  mode~ : JobsHarnessMode,
) -> Result[JobsHarness, @validation.DeclarationError] {
  match mode {
    MemoryHarness =>
      if queue.producer.transport is MemoryQueue {
        Ok({ queue, mode, })
      } else {
        Err(
          decl_error(
            "invalid_jobs_harness",
            "jobs harness",
            "a memory harness is requested for a \{queue.producer.transport.to_string()} queue declaration",
            "use the declared harness, or declare the memory transport",
          ),
        )
      }
    DeclaredHarness => Ok({ queue, mode, })
  }
}

///|
pub async fn JobsHarness::enqueue(
  self : JobsHarness,
  name : String,
  payload : @json.Json,
  idempotency_key~ : String? = None,
  delay_ms~ : Int64 = 0L,
  now_ms~ : Int64,
) -> Result[EnqueueResult, JobFailure] {
  self.queue.enqueue(name, payload, idempotency_key~, delay_ms~, now_ms~)
}

///|
pub async fn JobsHarness::tick(
  self : JobsHarness,
  now_ms : Int64,
) -> TickReport {
  self.queue.tick(now_ms)
}

///|
pub async fn JobsHarness::drain(
  self : JobsHarness,
  now_ms : Int64,
) -> TickReport {
  match self.queue.drain(now_ms) {
    Ok(report) => report
    Err(failure) => raise TestHarnessFailed(failure.message())
  }
}

///|
pub async fn JobsHarness::dead_letters(self : JobsHarness) -> Array[DeadLetter] {
  match self.queue.dead_letters() {
    Ok(letters) => letters
    Err(failure) => raise TestHarnessFailed(failure.message())
  }
}

///|
pub async fn JobsHarness::pending_count(self : JobsHarness) -> Int32 {
  match self.queue.pending_count() {
    Ok(count) => count
    Err(failure) => raise TestHarnessFailed(failure.message())
  }
}

///|
pub async fn JobsHarness::fire_schedule(
  self : JobsHarness,
  identity : String,
  now_ms : Int64,
) -> FireResult {
  match self.queue.fire_schedule(identity, now_ms) {
    Ok(result) => result
    Err(failure) => raise TestHarnessFailed(failure.message())
  }
}

///|
pub async fn JobsHarness::fire_cron(
  self : JobsHarness,
  cron_source : String,
  now_ms : Int64,
) -> Array[FireResult] {
  match self.queue.fire_cron(cron_source, now_ms) {
    Ok(results) => results
    Err(failure) => raise TestHarnessFailed(failure.message())
  }
}
