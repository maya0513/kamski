//! Recommended default rate limits for the auth endpoints
//! (spec A-10, A-14..A-16, A-19, A-20, A-31).
//!
//! Every credential-guarding auth endpoint requires a rate-limit
//! declaration; these builders are the recommended configuration
//! for each, ready to pass as the config's `rate_limits`. The
//! budgets are deliberately plain starting points, not a policy
//! the framework imposes: declare several limits (for example an
//! email-keyed limit beside an ip-keyed one) or your own numbers
//! when the deployment calls for it. Bucket keys are hashed by
//! the backend gate, so an email or session id is never stored
//! verbatim in the rate-limit store.

use std::sync::Arc;

use kamski_backend::{OnMissingIp, RateCounting, RateLimit, RateLimitKey};
use kamski_stores::RateLimitStore;

use crate::password_reset::normalize_email;

/// Login (A-10): failed attempts per normalized email, cleared by
/// a success, so a legitimate sign-in is not punished for earlier
/// typos while guessing against one account is bounded.
pub fn login_rate_limit(store: Arc<dyn RateLimitStore>) -> RateLimit {
    RateLimit::new(5, 900, store)
        .counting(RateCounting::Failures)
        .reset_on_success(true)
        .key(RateLimitKey::custom(|info| {
            info.input
                .body
                .get("email")
                .and_then(|email| email.as_str())
                .map(|email| {
                    let normalized = normalize_email(email);
                    if normalized.is_empty() {
                        // An empty address still needs a bucket:
                        // returning no key would answer 500 and
                        // break the uniform response.
                        "(empty)".to_string()
                    } else {
                        normalized
                    }
                })
        }))
}

/// Password reset request (A-14): requests per normalized email.
/// Counting requests, not failures, because the endpoint answers
/// uniformly and the mail itself is the resource being bounded.
pub fn password_reset_request_rate_limit(store: Arc<dyn RateLimitStore>) -> RateLimit {
    RateLimit::new(3, 3600, store)
        .counting(RateCounting::Requests)
        .key(RateLimitKey::custom(|info| {
            info.input
                .body
                .get("email")
                .and_then(|email| email.as_str())
                .map(|email| {
                    let normalized = normalize_email(email);
                    if normalized.is_empty() {
                        // An empty address still needs a bucket:
                        // returning no key would answer 500 and
                        // break the uniform response.
                        "(empty)".to_string()
                    } else {
                        normalized
                    }
                })
        }))
}

/// Password reset confirm (A-15): failed redemptions per client
/// IP, cleared by a success. The token is never handed to a key
/// function, so the limit cannot become a token oracle; keying by
/// IP is the partition that remains.
pub fn password_reset_confirm_rate_limit(
    store: Arc<dyn RateLimitStore>,
    on_missing_ip: OnMissingIp,
) -> RateLimit {
    RateLimit::new(10, 900, store)
        .counting(RateCounting::Failures)
        .reset_on_success(true)
        .key(RateLimitKey::Ip)
        .on_missing_ip(on_missing_ip)
}

/// Password change (A-16): failed current-password attempts per
/// session, cleared by a success. Requires the endpoint's session
/// requirement, which the change endpoint declares.
pub fn password_change_rate_limit(store: Arc<dyn RateLimitStore>) -> RateLimit {
    RateLimit::new(5, 900, store)
        .counting(RateCounting::Failures)
        .reset_on_success(true)
        .key(RateLimitKey::Session)
}

/// OAuth callback (A-19): callback requests per client IP. The
/// callback answers failures with a redirect, not a declared
/// error, so requests are what can be counted.
pub fn oauth_callback_rate_limit(
    store: Arc<dyn RateLimitStore>,
    on_missing_ip: OnMissingIp,
) -> RateLimit {
    RateLimit::new(30, 900, store)
        .counting(RateCounting::Requests)
        .key(RateLimitKey::Ip)
        .on_missing_ip(on_missing_ip)
}

/// Passkey ceremonies (A-20): options and verify requests per
/// client IP, applied to each of the four ceremony endpoints
/// (each endpoint keeps its own bucket). Registration is already
/// session-bound; the limit bounds challenge issuance and
/// verification work per client.
pub fn passkey_rate_limit(store: Arc<dyn RateLimitStore>, on_missing_ip: OnMissingIp) -> RateLimit {
    RateLimit::new(30, 900, store)
        .counting(RateCounting::Requests)
        .key(RateLimitKey::Ip)
        .on_missing_ip(on_missing_ip)
}
