//! The idempotency gate at dispatch position 11 (spec B-20..B-22):
//! key checks and replay before the rate-limit gate, the claim
//! after it, and completion or release once the response is
//! decided. Authentication and input validation run before all of
//! this, so their failures never hold a key; a rate-limit denial is
//! never stored, and a replay never consumes the limit.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use kamski_core::{Request, Resolved, Response};
use kamski_stores::{ClaimOutcome, IdempotencyRecord, IdempotencyState, StoredResponse};

use crate::dispatch::{Call, HandlerOutcome};
use crate::hash::hash_parts;
use crate::idempotency::{declares_idempotency_key_header, fingerprint};
use crate::types::Input;
use crate::{Endpoint, Router};

/// A key that passed the replay check and waits for the claim,
/// after the rate-limit gate.
pub(crate) struct PendingIdempotency {
    store_key: String,
    fingerprint: String,
}

/// A won claim, completed or released after the response.
pub(crate) struct IdempotencyClaim {
    store_key: String,
    claim_id: String,
}

impl Endpoint {
    /// Key checks and the replay lookup. `Ok(None)` means no
    /// idempotency is declared (and no key was sent, or the endpoint
    /// handles the header itself). `Err` is the response to answer:
    /// a key error, a replay, `409`, or `422`.
    pub(crate) fn idempotency_precheck(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        input: &Input,
        resolved: &Resolved,
    ) -> Result<Option<PendingIdempotency>, Response> {
        let sent = req.headers_all("idempotency-key");
        let Some(declaration) = &self.idempotency else {
            if !sent.is_empty() && !declares_idempotency_key_header(self.headers.as_ref()) {
                return Err(Response::error(400, "idempotency_key_not_declared"));
            }
            return Ok(None);
        };
        if sent.is_empty() {
            return Err(Response::error(400, "idempotency_key_required"));
        }
        if sent.len() > 1 || !valid_idempotency_key(sent[0]) {
            return Err(Response::error(400, "idempotency_key_invalid"));
        }
        let client_key = sent[0];

        let principal = {
            let outcome = catch_unwind(AssertUnwindSafe(|| {
                (declaration.principal)(input, resolved)
            }));
            match outcome {
                Ok(Some(principal))
                    if !principal.is_empty() && !principal.chars().any(char::is_control) =>
                {
                    principal
                }
                Ok(_) => {
                    router.report_error(
                        req,
                        call,
                        "idempotency_principal_failed",
                        format!(
                            "idempotency principal for {} {} returned no usable \
                             principal; return the authenticated principal (or, on \
                             a public endpoint, the input value that partitions \
                             keys) for every request",
                            self.method_name, self.path
                        ),
                    );
                    return Err(Response::error(500, "internal_error"));
                }
                Err(_) => {
                    router.report_error(
                        req,
                        call,
                        "idempotency_principal_failed",
                        format!(
                            "idempotency principal for {} {} panicked",
                            self.method_name, self.path
                        ),
                    );
                    return Err(Response::error(500, "internal_error"));
                }
            }
        };
        let fingerprint = match fingerprint(&self.method_name, &self.path, input) {
            Ok(fingerprint) => fingerprint,
            Err(cause) => {
                router.report_error(
                    req,
                    call,
                    "idempotency_fingerprint_failed",
                    format!(
                        "idempotency fingerprint for {} {} cannot be computed: {cause}",
                        self.method_name, self.path
                    ),
                );
                return Err(Response::error(500, "internal_error"));
            }
        };
        let store_key = hash_parts(&[
            "idempotency",
            &self.method_name,
            &self.path,
            &principal,
            client_key,
        ]);
        match declaration.store.peek(&store_key) {
            Ok(Some(record)) => Err(self.duplicate_response(&record, &fingerprint)),
            Ok(None) => Ok(Some(PendingIdempotency {
                store_key,
                fingerprint,
            })),
            Err(error) => {
                router.report_error(
                    req,
                    call,
                    "idempotency_store_failed",
                    format!(
                        "idempotency store for {} {} failed looking up the key: {error}",
                        self.method_name, self.path
                    ),
                );
                Err(Response::error(500, "internal_error"))
            }
        }
    }

    /// Claim the key after the rate-limit gate allowed the request.
    /// A claim that cannot be recorded refuses the request with
    /// `500` and the handler does not run, so the endpoint never
    /// executes unguarded (spec B-22).
    pub(crate) fn idempotency_claim(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        pending: PendingIdempotency,
    ) -> Result<IdempotencyClaim, Response> {
        let declaration = self
            .idempotency
            .as_ref()
            .expect("a pending claim implies a declaration");
        let claim_id = generate_claim_id();
        match declaration.store.claim(
            &pending.store_key,
            &pending.fingerprint,
            &claim_id,
            declaration.retain_pending_ms,
        ) {
            Ok(ClaimOutcome::Claimed) => Ok(IdempotencyClaim {
                store_key: pending.store_key,
                claim_id,
            }),
            // Another request won between the replay lookup and the
            // claim; answer from its record exactly as a replay
            // lookup would.
            Ok(ClaimOutcome::Duplicate(record)) => {
                Err(self.duplicate_response(&record, &pending.fingerprint))
            }
            Err(error) => {
                router.report_error(
                    req,
                    call,
                    "idempotency_store_failed",
                    format!(
                        "idempotency store for {} {} failed recording the claim: {error}",
                        self.method_name, self.path
                    ),
                );
                Err(Response::error(500, "internal_error"))
            }
        }
    }

    fn duplicate_response(&self, record: &IdempotencyRecord, fingerprint: &str) -> Response {
        if record.fingerprint != fingerprint {
            return Response::error(422, "idempotency_key_reused");
        }
        match (&record.state, &record.response) {
            (IdempotencyState::Completed, Some(stored)) => {
                let mut response = Response {
                    status: stored.status,
                    headers: stored
                        .headers
                        .iter()
                        .filter(|(name, _)| {
                            !name.eq_ignore_ascii_case("set-cookie")
                                && !name.eq_ignore_ascii_case("idempotency-replayed")
                        })
                        .cloned()
                        .collect(),
                    body: stored.body.clone(),
                };
                response
                    .headers
                    .push(("idempotency-replayed".to_string(), "true".to_string()));
                response
            }
            _ => Response::error(409, "idempotency_in_progress"),
        }
    }

    /// Complete or release the claim once the response is decided.
    /// A success or declared error is stored for replay (without
    /// `set-cookie`, which is never replayed); any other handler
    /// failure releases the claim so a retry executes again. A
    /// completion failure still returns the response and reports
    /// through onError (spec B-22).
    pub(crate) fn idempotency_finish(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        claim: &IdempotencyClaim,
        outcome: HandlerOutcome,
        response: &Response,
    ) {
        let declaration = self
            .idempotency
            .as_ref()
            .expect("a claim implies a declaration");
        let report = |cause: String| {
            router.report_error(req, call, "idempotency_store_failed", cause);
        };
        match outcome {
            HandlerOutcome::Success | HandlerOutcome::DeclaredError => {
                let stored = StoredResponse {
                    status: response.status,
                    headers: response
                        .headers
                        .iter()
                        .filter(|(name, _)| {
                            !name.eq_ignore_ascii_case("set-cookie")
                                && !name.eq_ignore_ascii_case("x-request-id")
                        })
                        .cloned()
                        .collect(),
                    body: response.body.clone(),
                };
                let stored_bytes = stored.body.len()
                    + stored
                        .headers
                        .iter()
                        .map(|(name, value)| name.len() + value.len())
                        .sum::<usize>();
                if stored_bytes > declaration.max_stored_response_bytes {
                    // Returned but not stored; releasing lets a repeat
                    // execute again instead of waiting out the lease.
                    if let Err(error) = declaration.store.release(&claim.store_key, &claim.claim_id)
                    {
                        report(format!(
                            "idempotency store for {} {} failed releasing an \
                             oversized response's claim: {error}",
                            self.method_name, self.path
                        ));
                    }
                    return;
                }
                match declaration.store.complete(
                    &claim.store_key,
                    &claim.claim_id,
                    stored,
                    declaration.retain_completed_ms,
                ) {
                    Ok(true) => {}
                    Ok(false) => report(format!(
                        "idempotency claim for {} {} was no longer held when the \
                         handler finished (the pending lease expired), so the \
                         response was not stored for replay; declare a longer \
                         retainPendingMs",
                        self.method_name, self.path
                    )),
                    Err(error) => report(format!(
                        "idempotency store for {} {} failed recording the \
                         completed response: {error}",
                        self.method_name, self.path
                    )),
                }
            }
            HandlerOutcome::Failure => {
                if let Err(error) = declaration.store.release(&claim.store_key, &claim.claim_id) {
                    report(format!(
                        "idempotency store for {} {} failed releasing the claim \
                         after a handler failure: {error}",
                        self.method_name, self.path
                    ));
                }
            }
        }
    }
}

/// One key per logical operation: 1 to 512 visible ASCII characters
/// (spec B-20). A space is not visible, so it is rejected too.
fn valid_idempotency_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 512 && key.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

static CLAIM_COUNTER: AtomicU64 = AtomicU64::new(0);

fn generate_claim_id() -> String {
    let count = CLAIM_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("claim-{}-{nanos:x}-{count:x}", std::process::id())
}
