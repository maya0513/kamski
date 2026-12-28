//! Testing harness (spec B-45): a test client with a cookie jar
//! over in-process dispatch, and a jobs harness that fires
//! schedules through the production queue path.
//!
//! The client speaks relative URLs only — there is no socket and
//! no host to resolve — and keeps cookies the way a browser would
//! for one origin: `Set-Cookie` values are stored by name and
//! path, a clearing cookie (`Max-Age=0` or an empty value) removes
//! the entry, and stored cookies ride later requests whose path
//! is under the cookie's path. `Secure`, `Domain`, and expiry
//! beyond `Max-Age=0` are not modelled; the harness clock does not
//! advance on its own. A client IP can be injected the way a
//! transport supplies it, so ip-keyed rate limits are testable
//! without forwarding headers.
//!
//! The jobs harness lives in `testing_jobs`.

use std::sync::Arc;

use kamski_core::{DeclarationError, Method, Request, Response};
use kamski_validation::Value;

use crate::Router;
use crate::hooks::DispatchContext;

struct StoredCookie {
    name: String,
    value: String,
    path: String,
}

/// An in-process test client: dispatch with a cookie jar.
pub struct TestClient {
    router: Arc<Router>,
    cookies: Vec<StoredCookie>,
    client_ip: Option<String>,
    default_headers: Vec<(String, String)>,
}

impl TestClient {
    pub fn new(router: Router) -> TestClient {
        TestClient::from_arc(Arc::new(router))
    }

    pub fn from_arc(router: Arc<Router>) -> TestClient {
        TestClient {
            router,
            cookies: Vec::new(),
            client_ip: None,
            default_headers: Vec::new(),
        }
    }

    pub fn router(&self) -> &Router {
        &self.router
    }

    /// Inject the client IP as a transport would supply it.
    /// A malformed value is an error naming the fix.
    pub fn set_client_ip(&mut self, ip: &str) -> Result<(), DeclarationError> {
        let mut context = DispatchContext::new();
        context.set_client_ip(ip)?;
        self.client_ip = context.client_ip().map(str::to_string);
        Ok(())
    }

    pub fn clear_client_ip(&mut self) {
        self.client_ip = None;
    }

    /// A header sent on every request unless the request sets the
    /// same name itself (for example `host` and `origin` for CSRF
    /// origin checks).
    pub fn set_default_header(&mut self, name: &str, value: &str) {
        let name = name.to_ascii_lowercase();
        self.default_headers.retain(|(n, _)| *n != name);
        self.default_headers.push((name, value.to_string()));
    }

    /// The jar's current value for a cookie name, if held.
    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies
            .iter()
            .find(|cookie| cookie.name == name)
            .map(|cookie| cookie.value.as_str())
    }

    pub fn clear_cookies(&mut self) {
        self.cookies.clear();
    }

    /// Start one request. `path` is a relative URL, optionally
    /// carrying a query string (`"/api/bookings?page=2"`).
    pub fn request(&mut self, method: &str, path: &str) -> TestRequest<'_> {
        TestRequest {
            client: self,
            method: method.to_string(),
            path: path.to_string(),
            headers: Vec::new(),
            body: Vec::new(),
        }
    }

    pub fn get(&mut self, path: &str) -> TestResponse {
        self.request("GET", path).send()
    }

    pub fn post_json(&mut self, path: &str, body: Value) -> TestResponse {
        self.request("POST", path).json(body).send()
    }

    fn dispatch(&mut self, request: TestRequestParts) -> TestResponse {
        let (path, query) = split_relative_url(&request.path);
        let method = Method::parse(&request.method).unwrap_or_else(|| {
            panic!(
                "test client method {:?} is not one of GET, HEAD, OPTIONS, POST, \
                 PUT, PATCH, DELETE",
                request.method
            )
        });
        let mut headers: Vec<(String, String)> = Vec::new();
        for (name, value) in &self.default_headers {
            if !request.headers.iter().any(|(n, _)| n == name) {
                headers.push((name.clone(), value.clone()));
            }
        }
        headers.extend(request.headers.iter().cloned());
        if !headers.iter().any(|(name, _)| name == "cookie") {
            let jar: Vec<String> = self
                .cookies
                .iter()
                .filter(|cookie| path.starts_with(&cookie.path))
                .map(|cookie| format!("{}={}", cookie.name, cookie.value))
                .collect();
            if !jar.is_empty() {
                headers.push(("cookie".to_string(), jar.join("; ")));
            }
        }
        let mut context = DispatchContext::new();
        if let Some(ip) = &self.client_ip {
            context
                .set_client_ip(ip)
                .expect("client ip was validated when set");
        }
        let response = self.router.dispatch_with_context(
            &Request {
                method,
                path: path.to_string(),
                query: query.to_string(),
                headers,
                body: request.body,
            },
            &context,
        );
        let set_cookies: Vec<String> = response
            .headers
            .iter()
            .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
            .map(|(_, value)| value.clone())
            .collect();
        for set_cookie in &set_cookies {
            self.store_cookie(set_cookie, path);
        }
        TestResponse { response }
    }

    fn store_cookie(&mut self, set_cookie: &str, request_path: &str) {
        let mut parts = set_cookie.split(';');
        let Some((name, value)) = parts.next().and_then(|pair| pair.trim().split_once('=')) else {
            return;
        };
        let (name, value) = (name.trim().to_string(), value.trim().to_string());
        let mut path = default_cookie_path(request_path);
        let mut clearing = value.is_empty();
        for attribute in parts {
            let attribute = attribute.trim();
            if let Some((key, attr_value)) = attribute.split_once('=') {
                match key.trim().to_ascii_lowercase().as_str() {
                    "path" if attr_value.starts_with('/') => {
                        path = attr_value.trim().to_string();
                    }
                    "max-age" if attr_value.trim() == "0" => clearing = true,
                    _ => {}
                }
            }
        }
        self.cookies
            .retain(|cookie| !(cookie.name == name && cookie.path == path));
        if !clearing {
            self.cookies.push(StoredCookie { name, value, path });
        }
    }
}

fn split_relative_url(url: &str) -> (&str, &str) {
    assert!(
        url.starts_with('/') && !url.starts_with("//"),
        "test client path {url:?} is not a relative URL; pass a path such as \
         \"/api/bookings\" — the harness dispatches in process and has no host \
         to resolve"
    );
    match url.split_once('?') {
        Some((path, query)) => (path, query),
        None => (url, ""),
    }
}

/// RFC 6265 default-path: the request path's directory.
fn default_cookie_path(request_path: &str) -> String {
    match request_path.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(index) => request_path[..index].to_string(),
    }
}

struct TestRequestParts {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

/// One test request being assembled; `send` dispatches it through
/// the client (and its cookie jar).
pub struct TestRequest<'a> {
    client: &'a mut TestClient,
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl TestRequest<'_> {
    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers
            .push((name.to_ascii_lowercase(), value.to_string()));
        self
    }

    pub fn body(mut self, body: Vec<u8>) -> Self {
        self.body = body;
        self
    }

    /// A JSON body with its content type.
    pub fn json(mut self, body: Value) -> Self {
        self.headers
            .push(("content-type".to_string(), "application/json".to_string()));
        self.body = body.to_string().into_bytes();
        self
    }

    pub fn send(self) -> TestResponse {
        let TestRequest {
            client,
            method,
            path,
            headers,
            body,
        } = self;
        client.dispatch(TestRequestParts {
            method,
            path,
            headers,
            body,
        })
    }
}

/// A dispatched response, with the jar already updated.
pub struct TestResponse {
    response: Response,
}

impl TestResponse {
    pub fn status(&self) -> u16 {
        self.response.status
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.response.header(name)
    }

    pub fn headers_all(&self, name: &str) -> Vec<&str> {
        self.response
            .headers
            .iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
            .collect()
    }

    pub fn body(&self) -> &[u8] {
        &self.response.body
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.response.body).into_owned()
    }

    /// The body parsed as JSON. Panics naming the body when it is
    /// not JSON, because a test asserting on JSON that is not
    /// there should say what arrived instead.
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.response.body).unwrap_or_else(|_| {
            panic!(
                "test response {} body is not JSON: {:?}",
                self.response.status,
                self.text()
            )
        })
    }

    pub fn into_response(self) -> Response {
        self.response
    }
}
