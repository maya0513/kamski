//! The session read pipeline: signature, absolute cap, expiry,
//! version check, then sliding renewal. Every step fails closed:
//! an expired, capped, or stale-without-refresh session is deleted
//! and read as no session, renewal never resurrects a session that
//! was deleted underneath the read, and a store failure is an error,
//! never an absent session.

use kamski_core::Request;
use kamski_stores::StoreResult;
use serde_json::Value;

use crate::session::{SessionManager, lock};
use crate::session_config::Session;
use crate::util::ceil_seconds;

impl SessionManager {
    pub fn read_session(&self, req: &Request) -> StoreResult<Option<Session>> {
        let Some(id) = self.verified_cookie_id(req) else {
            return Ok(None);
        };
        let now = self.now_ms();
        if self.max_lifetime_seconds.is_some() {
            match self.cap_end_ms(&id) {
                // No creation time, or the cap has been reached:
                // reject and delete, even if the store entry lives.
                Some(cap_end) if now < cap_end => {}
                _ => {
                    self.store.delete(&id)?;
                    return Ok(None);
                }
            }
        }
        let Some(record) = self.store.get(&id)? else {
            return Ok(None);
        };
        let mut expires_at_ms = record.expires_at_ms;
        if let Some(expires) = expires_at_ms
            && expires <= now
        {
            self.store.delete(&id)?;
            return Ok(None);
        }
        let mut data = record.data;
        if let Some(version) = &self.version
            && !version.is_current(&data)
        {
            match &version.refresh {
                Some(refresh) => {
                    let Some(refreshed) = refresh(&data) else {
                        self.store.delete(&id)?;
                        return Ok(None);
                    };
                    if !version.is_current(&refreshed) {
                        self.store.delete(&id)?;
                        return Ok(None);
                    }
                    // Save only if the session still exists: one
                    // deleted while the refresh ran stays deleted.
                    let remaining =
                        expires_at_ms.map(|expires| ceil_seconds(expires.saturating_sub(now)));
                    if !self
                        .store
                        .update_if_present(&id, refreshed.clone(), remaining)?
                    {
                        return Ok(None);
                    }
                    data = refreshed;
                }
                None => {
                    // Lazy expiry: this read still sees the session,
                    // the next one does not.
                    self.store.delete(&id)?;
                    return Ok(Some(Session {
                        id,
                        data,
                        expires_at_ms,
                        set_cookies: Vec::new(),
                    }));
                }
            }
        }
        let set_cookies = self.maybe_renew(&id, &data, expires_at_ms, now, &mut expires_at_ms)?;
        Ok(Some(Session {
            id,
            data,
            expires_at_ms,
            set_cookies,
        }))
    }

    /// Sliding renewal: when the remaining lifetime is inside the
    /// renew window, extend the store expiry (truncated by the
    /// absolute cap) and return fresh session and CSRF cookies with
    /// the same id and token, re-signed with the current secret.
    /// Entries without an expiry, and sessions already at their cap,
    /// are not renewed.
    fn maybe_renew(
        &self,
        id: &str,
        data: &Value,
        expires_at_ms: Option<u64>,
        now: u64,
        effective_expiry: &mut Option<u64>,
    ) -> StoreResult<Vec<String>> {
        if !self.sliding_expiration {
            return Ok(Vec::new());
        }
        let (Some(ttl), Some(expires)) = (self.ttl_seconds, expires_at_ms) else {
            return Ok(Vec::new());
        };
        if expires.saturating_sub(now) > self.renew_within_seconds.saturating_mul(1000) {
            return Ok(Vec::new());
        }
        let mut new_expiry = now.saturating_add(ttl.saturating_mul(1000));
        if let Some(cap_end) = self.cap_end_ms(id) {
            new_expiry = new_expiry.min(cap_end);
        }
        if new_expiry <= expires {
            return Ok(Vec::new());
        }
        {
            let mut renewed = lock(&self.renewed);
            if renewed
                .iter()
                .any(|(seen_id, seen_expiry)| seen_id == id && *seen_expiry == expires)
            {
                // A concurrent read already renewed from this expiry.
                *effective_expiry = Some(new_expiry);
                return Ok(Vec::new());
            }
            renewed.push((id.to_string(), expires));
            if renewed.len() > 128 {
                renewed.remove(0);
            }
        }
        let max_age = ceil_seconds(new_expiry.saturating_sub(now));
        // A session deleted after our read is not resurrected by the
        // renewal, and no renewal cookie is issued for it. The
        // caller still sees the session it read; the next read finds
        // none.
        if !self
            .store
            .update_if_present(id, data.clone(), Some(max_age))?
        {
            return Ok(Vec::new());
        }
        *effective_expiry = Some(new_expiry);
        Ok(vec![
            self.session_cookie(id, Some(max_age)),
            self.csrf_cookie(id, Some(max_age)),
        ])
    }
}
