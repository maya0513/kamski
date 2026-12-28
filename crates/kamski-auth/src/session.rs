//! Session manager: signed session and CSRF cookies over a
//! `SessionStore`, with sliding expiration, an absolute lifetime
//! cap, rotation, version checks, secret rotation, and `__Host-`
//! cookie names. Reading lives in `session_read`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use kamski_core::{Capability, DeclarationError, Request};
use kamski_stores::{Scope, SessionStore, StoreResult};
use serde_json::Value;

use crate::cookie::{CookieNames, SameSite, resolve_cookie_names};
use crate::origin::OriginCheck;
use crate::session_config::{
    CreatedSession, MAX_PREVIOUS_SECRETS, Session, SessionConfig, check_origin_declaration,
    check_secret, check_sliding,
};
use crate::util::{Clock, RandomSource, ceil_seconds, sign, system_now_ms};
use crate::version::VersionCheck;

pub struct SessionManager {
    pub(crate) instance_id: u64,
    pub(crate) secret: Vec<u8>,
    pub(crate) previous_secrets: Vec<Vec<u8>>,
    pub(crate) store: Arc<dyn SessionStore>,
    pub(crate) names: CookieNames,
    pub(crate) ttl_seconds: Option<u64>,
    pub(crate) secure: bool,
    pub(crate) same_site: SameSite,
    pub(crate) sliding_expiration: bool,
    pub(crate) renew_within_seconds: u64,
    pub(crate) max_lifetime_seconds: Option<u64>,
    pub(crate) version: Option<VersionCheck>,
    pub(crate) origin_check: OriginCheck,
    pub(crate) origin_scheme: String,
    pub(crate) clock: Option<Clock>,
    pub(crate) random: Option<RandomSource>,
    /// Verified signatures, so repeated checks within a request do
    /// not re-run HMACs. Secrets are immutable per manager, so a
    /// cached verdict cannot go stale; the store is still read on
    /// every session read.
    pub(crate) signature_cache: Mutex<HashMap<(String, String, String), bool>>,
    /// (session id, pre-renewal expiry) pairs already renewed, so
    /// concurrent reads of one request renew at most once.
    pub(crate) renewed: Mutex<Vec<(String, u64)>>,
}

impl SessionManager {
    pub fn new(config: SessionConfig) -> Result<Self, DeclarationError> {
        check_secret("secret", &config.secret)?;
        if config.previous_secrets.len() > MAX_PREVIOUS_SECRETS {
            return Err(DeclarationError(format!(
                "session manager declares {} previous_secrets; declare at most {} \
                 and retire older secrets, because every previous secret keeps \
                 cookies signed with it valid",
                config.previous_secrets.len(),
                MAX_PREVIOUS_SECRETS
            )));
        }
        for (index, previous) in config.previous_secrets.iter().enumerate() {
            check_secret(&format!("previous_secrets[{index}]"), previous)?;
            if *previous == config.secret || config.previous_secrets[..index].contains(previous) {
                return Err(DeclarationError(format!(
                    "session manager previous_secrets[{index}] duplicates the current \
                     secret or an earlier previous secret; list each retired secret \
                     once, and only while its cookies should stay valid"
                )));
            }
        }
        let names = resolve_cookie_names(
            &config.cookie_name,
            &config.csrf_cookie_name,
            config.host_prefix,
            config.secure,
        )?;
        if config.ttl_seconds == Some(0) {
            return Err(DeclarationError(
                "session manager ttl_seconds is 0; declare a positive ttl_seconds \
                 or None for sessions that do not expire by age"
                    .to_string(),
            ));
        }
        let renew_within_seconds = check_sliding(&config)?;
        if let Some(cap) = config.max_lifetime_seconds {
            if cap == 0 {
                return Err(DeclarationError(
                    "session manager max_lifetime_seconds is 0; declare a positive \
                     absolute cap or None for no cap"
                        .to_string(),
                ));
            }
            if let Some(ttl) = config.ttl_seconds
                && cap <= ttl
            {
                return Err(DeclarationError(format!(
                    "session manager max_lifetime_seconds {cap} does not exceed \
                     ttl_seconds {ttl}; declare a cap longer than the ttl, or drop \
                     the cap if the ttl alone is the intended lifetime"
                )));
            }
        }
        let origin_scheme = check_origin_declaration(&config)?;
        // Instance ids distinguish managers in capability matching:
        // a CSRF requirement only accepts a session provided by the
        // same manager instance. Ids are process-local and never 0,
        // which means "any instance" in a required capability.
        static NEXT_INSTANCE_ID: AtomicU64 = AtomicU64::new(1);
        Ok(Self {
            instance_id: NEXT_INSTANCE_ID.fetch_add(1, Ordering::Relaxed),
            secret: config.secret,
            previous_secrets: config.previous_secrets,
            store: config.store,
            names,
            ttl_seconds: config.ttl_seconds,
            secure: config.secure,
            same_site: config.same_site,
            sliding_expiration: config.sliding_expiration,
            renew_within_seconds,
            max_lifetime_seconds: config.max_lifetime_seconds,
            version: config.version,
            origin_check: config.origin_check,
            origin_scheme,
            clock: config.clock,
            random: config.random,
            signature_cache: Mutex::new(HashMap::new()),
            renewed: Mutex::new(Vec::new()),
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

    /// The scope the session store declares (spec S-01). This is
    /// what a session requirement exposes beside its endpoint so a
    /// multi-process transport can refuse a process-scope session
    /// store at registration (spec B-50).
    pub fn store_scope(&self) -> Scope {
        self.store.scope()
    }

    /// The resolved session cookie name, with any `__Host-` prefix.
    pub fn session_cookie_name(&self) -> &str {
        &self.names.session
    }

    /// The resolved CSRF cookie name, with any `__Host-` prefix.
    pub fn csrf_cookie_name(&self) -> &str {
        &self.names.csrf
    }

    /// Whether the CSRF requirement checks the request origin.
    pub fn origin_check(&self) -> OriginCheck {
        self.origin_check
    }

    /// The scheme the CSRF origin check expects.
    pub fn origin_scheme(&self) -> &str {
        &self.origin_scheme
    }

    /// Create a session. A store failure is returned and no cookie
    /// is issued for a session that was not saved.
    pub fn create_session(&self, data: Value) -> StoreResult<CreatedSession> {
        self.create_inner(data, self.now_ms())
    }

    /// Issue a fresh session id for the data of the request's
    /// session and delete the old one (for example after login or a
    /// privilege change). The absolute cap, when declared, keeps
    /// counting from the original creation. `None` when the request
    /// carries no live session.
    pub fn rotate_session(&self, req: &Request) -> StoreResult<Option<CreatedSession>> {
        let Some(session) = self.read_session(req)? else {
            return Ok(None);
        };
        let created_ms = self
            .created_ms(&session.id)
            .unwrap_or_else(|| self.now_ms());
        let created = self.create_inner(session.data, created_ms)?;
        self.store.delete(&session.id)?;
        Ok(Some(created))
    }

    /// Rotate by id with replacement data: delete `old_id` and issue
    /// a fresh session. The cap's creation time is carried over when
    /// the old id carries one.
    pub fn rotate_session_by_id(&self, old_id: &str, data: Value) -> StoreResult<CreatedSession> {
        let created_ms = self.created_ms(old_id).unwrap_or_else(|| self.now_ms());
        let created = self.create_inner(data, created_ms)?;
        self.store.delete(old_id)?;
        Ok(created)
    }

    /// Replace a live session's data, resetting its ttl (truncated
    /// by the absolute cap). Returns `false` without saving when the
    /// session is missing, expired, deleted, or past its cap: an
    /// update never resurrects a session.
    pub fn update_session(&self, id: &str, data: Value) -> StoreResult<bool> {
        let now = self.now_ms();
        if self.max_lifetime_seconds.is_some() {
            match self.cap_end_ms(id) {
                Some(cap_end) if now < cap_end => {}
                _ => {
                    self.store.delete(id)?;
                    return Ok(false);
                }
            }
        }
        match self.store.get(id)? {
            Some(record) if record.expires_at_ms.is_none_or(|expires| expires > now) => {}
            Some(_) => {
                self.store.delete(id)?;
                return Ok(false);
            }
            None => return Ok(false),
        }
        let ttl = self.effective_ttl_seconds(id, now);
        // Atomic against a concurrent delete where the store
        // supports it: a deleted session is not resurrected.
        self.store.update_if_present(id, data, ttl)
    }

    /// Destroy the request's session. Clearing cookies are returned
    /// only when the delete succeeded; on a store failure the error
    /// is returned instead of pretending the session is gone.
    pub fn destroy_session(&self, req: &Request) -> StoreResult<Vec<String>> {
        if let Some(id) = self.verified_cookie_id(req) {
            self.store.delete(&id)?;
        }
        Ok(self.clearing_cookies())
    }

    /// Destroy the session a presented `Cookie` header value
    /// names, as an endpoint handler sees it through a declared
    /// `cookie` input header. This is how a login, OAuth callback,
    /// or passkey authentication endpoint destroys the session the
    /// browser already carried before issuing the authenticated
    /// one, so a pre-login id never survives authentication
    /// (fixation defense). A missing, duplicated, or unverifiable
    /// cookie destroys nothing and still answers the clearing
    /// cookies; a store failure is returned, never disguised.
    pub fn destroy_presented_session(
        &self,
        cookie_header: Option<&str>,
    ) -> StoreResult<Vec<String>> {
        if let Some(id) = self.verified_cookie_header_id(cookie_header) {
            self.store.delete(&id)?;
        }
        Ok(self.clearing_cookies())
    }

    pub fn destroy_session_by_id(&self, id: &str) -> StoreResult<Vec<String>> {
        self.store.delete(id)?;
        Ok(self.clearing_cookies())
    }

    /// The CSRF token for a session, signed with the current secret.
    pub fn csrf_token(&self, session_id: &str) -> String {
        sign(&self.secret, "csrf", session_id)
    }

    /// Whether a presented CSRF token matches the session, under the
    /// current or any previous secret.
    pub fn verify_csrf_token(&self, session_id: &str, presented: &str) -> bool {
        self.verify_signature("csrf", session_id, presented)
    }

    pub(crate) fn now_ms(&self) -> u64 {
        match &self.clock {
            Some(clock) => clock(),
            None => system_now_ms(),
        }
    }

    /// Creation time embedded in the id, when the cap is declared
    /// and the id carries one.
    pub(crate) fn created_ms(&self, id: &str) -> Option<u64> {
        self.max_lifetime_seconds?;
        let (_, created) = id.split_once('.')?;
        if created.is_empty() || !created.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        created.parse().ok()
    }

    pub(crate) fn cap_end_ms(&self, id: &str) -> Option<u64> {
        let cap = self.max_lifetime_seconds?;
        let created = self.created_ms(id)?;
        Some(created.saturating_add(cap.saturating_mul(1000)))
    }

    /// TTL to store and advertise for a session created or updated
    /// at `now`, truncated by the absolute cap.
    pub(crate) fn effective_ttl_seconds(&self, id: &str, now: u64) -> Option<u64> {
        let cap_remaining = self
            .cap_end_ms(id)
            .map(|cap_end| ceil_seconds(cap_end.saturating_sub(now)));
        match (self.ttl_seconds, cap_remaining) {
            (Some(ttl), Some(cap)) => Some(ttl.min(cap)),
            (Some(ttl), None) => Some(ttl),
            (None, cap) => cap,
        }
    }

    fn create_inner(&self, data: Value, created_ms: u64) -> StoreResult<CreatedSession> {
        let uuid = self.new_uuid();
        let id = if self.max_lifetime_seconds.is_some() {
            format!("{uuid}.{created_ms}")
        } else {
            uuid
        };
        let now = self.now_ms();
        let ttl = self.effective_ttl_seconds(&id, now);
        self.store.set(&id, data.clone(), ttl)?;
        let expires_at_ms = ttl.map(|ttl| now.saturating_add(ttl.saturating_mul(1000)));
        Ok(CreatedSession {
            set_cookie: self.session_cookie(&id, ttl),
            csrf_set_cookie: self.csrf_cookie(&id, ttl),
            session: Session {
                id,
                data,
                expires_at_ms,
                set_cookies: Vec::new(),
            },
        })
    }
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
