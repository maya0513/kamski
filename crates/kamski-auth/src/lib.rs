use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use kamski_core::{Capability, DeclarationError, Prior, Request, Requirement, Response};
use kamski_stores::SessionStore;
use serde_json::{Value, json};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SameSite {
    Lax,
    Strict,
}

impl SameSite {
    fn as_str(self) -> &'static str {
        match self {
            SameSite::Lax => "Lax",
            SameSite::Strict => "Strict",
        }
    }
}

pub struct SessionConfig {
    pub secret: Vec<u8>,
    pub store: Arc<dyn SessionStore>,
    pub cookie_name: String,
    pub csrf_cookie_name: String,
    pub ttl_seconds: Option<u64>,
    pub secure: bool,
    pub same_site: SameSite,
}

impl SessionConfig {
    pub fn new(secret: Vec<u8>, store: Arc<dyn SessionStore>) -> Self {
        Self {
            secret,
            store,
            cookie_name: "kamski_session".to_string(),
            csrf_cookie_name: "kamski_csrf".to_string(),
            ttl_seconds: None,
            secure: true,
            same_site: SameSite::Lax,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub id: String,
    pub data: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CreatedSession {
    pub session: Session,
    pub set_cookie: String,
    pub csrf_set_cookie: String,
}

pub struct SessionManager {
    instance_id: u64,
    secret: Vec<u8>,
    store: Arc<dyn SessionStore>,
    cookie_name: String,
    csrf_cookie_name: String,
    ttl_seconds: Option<u64>,
    secure: bool,
    same_site: SameSite,
}

impl SessionManager {
    pub fn new(config: SessionConfig) -> Result<Self, DeclarationError> {
        if config.secret.len() < 32 {
            return Err(DeclarationError(format!(
                "session manager secret is {} bytes; declare a secret of at least 32 bytes, \
                 for example from a generated random value kept outside the source tree",
                config.secret.len()
            )));
        }
        check_cookie_name("cookie_name", &config.cookie_name)?;
        check_cookie_name("csrf_cookie_name", &config.csrf_cookie_name)?;
        if config.cookie_name == config.csrf_cookie_name {
            return Err(DeclarationError(
                "session manager cookie_name and csrf_cookie_name are the same; \
                 declare two different cookie names so the session and CSRF cookies \
                 do not overwrite each other"
                    .to_string(),
            ));
        }
        // Instance ids distinguish managers in capability matching:
        // a CSRF requirement only accepts a session provided by the
        // same manager instance. Ids are process-local and never 0,
        // which means "any instance" in a required capability.
        static NEXT_INSTANCE_ID: AtomicU64 = AtomicU64::new(1);
        Ok(Self {
            instance_id: NEXT_INSTANCE_ID.fetch_add(1, Ordering::Relaxed),
            secret: config.secret,
            store: config.store,
            cookie_name: config.cookie_name,
            csrf_cookie_name: config.csrf_cookie_name,
            ttl_seconds: config.ttl_seconds,
            secure: config.secure,
            same_site: config.same_site,
        })
    }

    /// This manager's instance id, as named in the capabilities its
    /// requirements provide and require.
    pub fn instance_id(&self) -> u64 {
        self.instance_id
    }

    /// The capability a session from this manager provides.
    pub fn session_capability(&self) -> Capability {
        Capability::new("session", self.instance_id)
    }

    /// The capability a CSRF check bound to this manager provides.
    pub fn csrf_capability(&self) -> Capability {
        Capability::new("csrf", self.instance_id)
    }

    pub fn create_session(&self, data: Value) -> CreatedSession {
        let id = new_session_id();
        self.store.set(&id, data.clone(), self.ttl_seconds);
        let signed = format!("{}.{}", id, self.sign("session", &id));
        CreatedSession {
            set_cookie: self.cookie(&self.cookie_name, &signed, true, self.ttl_seconds),
            csrf_set_cookie: self.cookie(
                &self.csrf_cookie_name,
                &self.csrf_token(&id),
                false,
                self.ttl_seconds,
            ),
            session: Session { id, data },
        }
    }

    pub fn read_session(&self, req: &Request) -> Option<Session> {
        let id = self.verified_cookie_id(req)?;
        let record = self.store.get(&id)?;
        if let Some(expires_at_ms) = record.expires_at_ms
            && expires_at_ms <= now_ms()
        {
            return None;
        }
        Some(Session {
            id,
            data: record.data,
        })
    }

    pub fn update_session(&self, id: &str, data: Value) {
        self.store.set(id, data, self.ttl_seconds);
    }

    pub fn destroy_session(&self, req: &Request) -> Vec<String> {
        if let Some(id) = self.verified_cookie_id(req) {
            self.store.delete(&id);
        }
        self.clearing_cookies()
    }

    pub fn destroy_session_by_id(&self, id: &str) -> Vec<String> {
        self.store.delete(id);
        self.clearing_cookies()
    }

    pub fn csrf_token(&self, session_id: &str) -> String {
        self.sign("csrf", session_id)
    }

    fn sign(&self, purpose: &str, session_id: &str) -> String {
        let mut mac =
            HmacSha256::new_from_slice(&self.secret).expect("HMAC accepts a key of any length");
        mac.update(format!("{purpose}:{session_id}").as_bytes());
        URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    }

    fn verified_cookie_id(&self, req: &Request) -> Option<String> {
        let mut values = Vec::new();
        for (name, header) in &req.headers {
            if !name.eq_ignore_ascii_case("cookie") {
                continue;
            }
            for pair in header.split(';') {
                let pair = pair.trim();
                if let Some((cookie_name, value)) = pair.split_once('=')
                    && cookie_name.trim() == self.cookie_name
                {
                    values.push(value.trim().to_string());
                }
            }
        }
        if values.len() != 1 {
            return None;
        }
        let (id, signature) = values[0].split_once('.')?;
        if !is_uuid_shape(id) {
            return None;
        }
        if !constant_time_eq(signature.as_bytes(), self.sign("session", id).as_bytes()) {
            return None;
        }
        Some(id.to_string())
    }

    fn cookie(&self, name: &str, value: &str, http_only: bool, max_age: Option<u64>) -> String {
        let mut cookie = format!("{name}={value}; Path=/");
        if http_only {
            cookie.push_str("; HttpOnly");
        }
        cookie.push_str(&format!("; SameSite={}", self.same_site.as_str()));
        if self.secure {
            cookie.push_str("; Secure");
        }
        if let Some(max_age) = max_age {
            cookie.push_str(&format!("; Max-Age={max_age}"));
        }
        cookie
    }

    fn clearing_cookies(&self) -> Vec<String> {
        vec![
            self.cookie(&self.cookie_name, "", true, Some(0)),
            self.cookie(&self.csrf_cookie_name, "", false, Some(0)),
        ]
    }
}

fn check_cookie_name(field: &str, name: &str) -> Result<(), DeclarationError> {
    let valid = !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_graphic() && !matches!(b, b'=' | b';' | b',' | b'"'));
    if valid {
        Ok(())
    } else {
        Err(DeclarationError(format!(
            "session manager {field} {name:?} is not a usable cookie name; \
             declare a non-empty name without spaces, separators, or control characters"
        )))
    }
}

fn new_session_id() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("the operating system random source must be available");
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    )
}

fn is_uuid_shape(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    bytes.iter().enumerate().all(|(i, b)| match i {
        8 | 13 | 18 | 23 => *b == b'-',
        _ => b.is_ascii_hexdigit(),
    })
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct SessionRequirement {
    manager: Arc<SessionManager>,
    provides: [Capability; 1],
}

impl Requirement for SessionRequirement {
    fn name(&self) -> &str {
        "session"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn resolve(&self, req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        match self.manager.read_session(req) {
            Some(session) => Ok(json!({ "id": session.id, "data": session.data })),
            None => Err(Response::error(401, "unauthorized")),
        }
    }
}

pub struct CsrfRequirement {
    manager: Arc<SessionManager>,
    provides: [Capability; 1],
    requires: [Capability; 1],
}

impl Requirement for CsrfRequirement {
    fn name(&self) -> &str {
        "csrf"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn requires(&self) -> &[Capability] {
        &self.requires
    }

    fn resolve(&self, req: &Request, prior: &Prior<'_>) -> Result<Value, Response> {
        // The session value must come from the same manager instance:
        // declaration-time checking enforces the ordering, and looking
        // the value up by that exact capability keeps a direct call
        // (or another manager's session) failing closed.
        let session_id = prior
            .get_capability(self.manager.session_capability())
            .and_then(|value| value.get("id"))
            .and_then(Value::as_str);
        let presented = req.header("x-csrf-token");
        match (session_id, presented) {
            (Some(id), Some(token))
                if constant_time_eq(token.as_bytes(), self.manager.csrf_token(id).as_bytes()) =>
            {
                Ok(Value::Bool(true))
            }
            _ => Err(Response::error(403, "csrf_failed")),
        }
    }
}

pub fn session_requirement(manager: Arc<SessionManager>) -> SessionRequirement {
    let provides = [manager.session_capability()];
    SessionRequirement { manager, provides }
}

pub fn csrf_requirement(manager: Arc<SessionManager>) -> CsrfRequirement {
    let provides = [manager.csrf_capability()];
    let requires = [manager.session_capability()];
    CsrfRequirement {
        manager,
        provides,
        requires,
    }
}
