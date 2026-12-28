//! Session version check: a session whose stored version no longer
//! matches the current version is refreshed or expired on read.
//!
//! The callbacks are held by the session manager and capture
//! whatever context they need (a user store, an epoch counter); no
//! per-request context is passed in. Every read of a versioned
//! manager runs the check — there is no read path that skips it.

use std::sync::Arc;

use serde_json::Value;

type VersionOf = Arc<dyn Fn(&Value) -> Option<String> + Send + Sync>;
type Refresh = Arc<dyn Fn(&Value) -> Option<Value> + Send + Sync>;

/// Version check declaration for a session manager.
///
/// `of` extracts the version stored in the session data (for
/// example a credential epoch); `current` computes the version that
/// data should carry now, and may look the user up from the data.
/// The session is current only when both return the same `Some`
/// value. With `refresh`, a stale session is replaced by the
/// refreshed data (kept only if it is then current); returning
/// `None` expires the session. Without `refresh`, a stale session
/// is returned once and deleted, so the next read finds no session
/// (lazy expiry).
#[derive(Clone)]
pub struct VersionCheck {
    pub(crate) of: VersionOf,
    pub(crate) current: VersionOf,
    pub(crate) refresh: Option<Refresh>,
}

impl VersionCheck {
    pub fn new(
        of: impl Fn(&Value) -> Option<String> + Send + Sync + 'static,
        current: impl Fn(&Value) -> Option<String> + Send + Sync + 'static,
    ) -> VersionCheck {
        VersionCheck {
            of: Arc::new(of),
            current: Arc::new(current),
            refresh: None,
        }
    }

    pub fn with_refresh(
        mut self,
        refresh: impl Fn(&Value) -> Option<Value> + Send + Sync + 'static,
    ) -> VersionCheck {
        self.refresh = Some(Arc::new(refresh));
        self
    }

    pub(crate) fn is_current(&self, data: &Value) -> bool {
        match ((self.of)(data), (self.current)(data)) {
            (Some(stored), Some(current)) => stored == current,
            _ => false,
        }
    }
}
