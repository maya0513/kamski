//! Cookie issuing and verification for the session manager:
//! signing under the current secret, verifying under current and
//! previous secrets.

use kamski_core::Request;

use crate::cookie::render_cookie;
use crate::session::{SessionManager, lock};
use crate::util::{constant_time_eq, fill_random, sign};

impl SessionManager {
    pub(crate) fn session_cookie(&self, id: &str, max_age: Option<u64>) -> String {
        let signed = format!("{id}.{}", sign(&self.secret, "session", id));
        render_cookie(
            &self.names.session,
            &signed,
            true,
            self.same_site,
            self.secure,
            max_age,
        )
    }

    pub(crate) fn csrf_cookie(&self, id: &str, max_age: Option<u64>) -> String {
        render_cookie(
            &self.names.csrf,
            &self.csrf_token(id),
            false,
            self.same_site,
            self.secure,
            max_age,
        )
    }

    pub(crate) fn clearing_cookies(&self) -> Vec<String> {
        vec![
            render_cookie(
                &self.names.session,
                "",
                true,
                self.same_site,
                self.secure,
                Some(0),
            ),
            render_cookie(
                &self.names.csrf,
                "",
                false,
                self.same_site,
                self.secure,
                Some(0),
            ),
        ]
    }

    /// The session id from a request cookie whose signature verifies
    /// under the current or a previous secret. Duplicate session
    /// cookies and malformed ids read as no session.
    pub(crate) fn verified_cookie_id(&self, req: &Request) -> Option<String> {
        let mut values = Vec::new();
        for (name, header) in &req.headers {
            if !name.eq_ignore_ascii_case("cookie") {
                continue;
            }
            for pair in header.split(';') {
                let pair = pair.trim();
                if let Some((cookie_name, value)) = pair.split_once('=')
                    && cookie_name.trim() == self.names.session
                {
                    values.push(value.trim().to_string());
                }
            }
        }
        self.verified_cookie_values(&values)
    }

    /// The verified session id from one `Cookie` header value, as
    /// an endpoint handler sees it through a declared `cookie`
    /// input header. Same rules as the request form: duplicates
    /// and malformed ids read as no session.
    pub(crate) fn verified_cookie_header_id(&self, header: Option<&str>) -> Option<String> {
        let header = header?;
        let values: Vec<String> = header
            .split(';')
            .filter_map(|pair| pair.trim().split_once('='))
            .filter(|(name, _)| name.trim() == self.names.session)
            .map(|(_, value)| value.trim().to_string())
            .collect();
        self.verified_cookie_values(&values)
    }

    fn verified_cookie_values(&self, values: &[String]) -> Option<String> {
        if values.len() != 1 {
            return None;
        }
        let (id, signature) = values[0].rsplit_once('.')?;
        if !is_session_id_shape(id) {
            return None;
        }
        if !self.verify_signature("session", id, signature) {
            return None;
        }
        Some(id.to_string())
    }

    pub(crate) fn verify_signature(&self, purpose: &str, id: &str, presented: &str) -> bool {
        let key = (purpose.to_string(), id.to_string(), presented.to_string());
        if let Some(verdict) = lock(&self.signature_cache).get(&key) {
            return *verdict;
        }
        let mut verdict = false;
        for secret in std::iter::once(&self.secret).chain(&self.previous_secrets) {
            let expected = sign(secret, purpose, id);
            verdict |= constant_time_eq(presented.as_bytes(), expected.as_bytes());
        }
        let mut cache = lock(&self.signature_cache);
        if cache.len() >= 1024 {
            cache.clear();
        }
        cache.insert(key, verdict);
        verdict
    }

    pub(crate) fn new_uuid(&self) -> String {
        let mut bytes = [0u8; 16];
        fill_random(&self.random, &mut bytes);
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
}

/// `<uuid>` or `<uuid>.<creation epoch milliseconds>`.
fn is_session_id_shape(id: &str) -> bool {
    let (uuid, created) = match id.split_once('.') {
        Some((uuid, created)) => (uuid, Some(created)),
        None => (id, None),
    };
    let bytes = uuid.as_bytes();
    let uuid_ok = bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => *b == b'-',
            _ => b.is_ascii_hexdigit(),
        });
    uuid_ok
        && created.is_none_or(|created| {
            !created.is_empty() && created.bytes().all(|b| b.is_ascii_digit())
        })
}
