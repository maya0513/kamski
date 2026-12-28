//! Endpoint idempotency declaration (spec B-20..B-22): the policy,
//! its declaration-time checks, and the validated-input fingerprint.
//! The gate itself lives in `idempotency_gate`.
//!
//! The guarantee is exactly as wide as the store's declared scope,
//! and it is not exactly-once execution: the pending retention is a
//! lease, so a handler running longer than it lets a duplicate claim
//! the key and execute concurrently. Replay also ends early when
//! the completed retention expires, the store evicts the entry, the
//! response exceeds the stored-response cap, or recording the
//! completion fails after the handler ran.

use std::sync::Arc;

use kamski_core::{DeclarationError, Method, Resolved};
use kamski_stores::EndpointIdempotencyStore;
use kamski_validation::{Schema, Value};

use crate::declare::fail;
use crate::hash::hash_parts;
use crate::types::{BodyKind, Input, Output};

pub(crate) type PrincipalFn = Arc<dyn Fn(&Input, &Resolved) -> Option<String> + Send + Sync>;

/// The idempotency policy one endpoint declares. The principal
/// function names whose key this is — from the resolved requirement
/// values on an authenticated endpoint, or from the input on a
/// public one, where it partitions keys without authenticating
/// anyone. Returning `None`, an empty value, or a value with control
/// characters breaks the principal contract and answers `500`
/// without running the handler.
pub struct EndpointIdempotency {
    pub principal: PrincipalFn,
    /// How long a running claim blocks duplicates. Declare it longer
    /// than the handler can run; past it, a duplicate may claim the
    /// key and execute concurrently.
    pub retain_pending_ms: u64,
    /// How long the completed response replays. `0` keeps only the
    /// concurrent guard.
    pub retain_completed_ms: u64,
    /// The largest response stored for replay, measured over the
    /// body and headers. A larger response is returned but not
    /// stored, so a repeat executes again.
    pub max_stored_response_bytes: usize,
    pub store: Arc<dyn EndpointIdempotencyStore>,
}

impl EndpointIdempotency {
    /// A policy with a 60-second pending lease, a one-day completed
    /// retention, and a 64 KiB stored-response cap.
    pub fn new<F>(principal: F, store: Arc<dyn EndpointIdempotencyStore>) -> EndpointIdempotency
    where
        F: Fn(&Input, &Resolved) -> Option<String> + Send + Sync + 'static,
    {
        EndpointIdempotency {
            principal: Arc::new(principal),
            retain_pending_ms: 60_000,
            retain_completed_ms: 86_400_000,
            max_stored_response_bytes: 65_536,
            store,
        }
    }

    pub fn retain_pending_ms(mut self, ms: u64) -> EndpointIdempotency {
        self.retain_pending_ms = ms;
        self
    }

    pub fn retain_completed_ms(mut self, ms: u64) -> EndpointIdempotency {
        self.retain_completed_ms = ms;
        self
    }

    pub fn max_stored_response_bytes(mut self, bytes: usize) -> EndpointIdempotency {
        self.max_stored_response_bytes = bytes;
        self
    }
}

pub(crate) struct IdempotencyCheck<'a> {
    pub method: Method,
    pub output: &'a Output,
    pub body_kind: BodyKind,
    pub has_body: bool,
    pub headers: Option<&'a Schema>,
    pub webhook: bool,
    pub success_status: u16,
    pub error_statuses: &'a [u16],
}

pub(crate) fn check_idempotency(
    label: &str,
    declaration: &EndpointIdempotency,
    check: &IdempotencyCheck<'_>,
) -> Result<(), DeclarationError> {
    if matches!(check.method, Method::Get | Method::Head | Method::Options) {
        return Err(fail(
            label,
            "idempotency cannot be declared on a safe method: a safe request \
             must already be repeatable, so the key would promise a guarantee \
             the method itself owes; remove the idempotency declaration"
                .into(),
        ));
    }
    if check.webhook {
        return Err(fail(
            label,
            "idempotency cannot stand beside webhook: the provider does not \
             send an Idempotency-Key, so deduplicate deliveries on the \
             provider event identity or the state transition instead"
                .into(),
        ));
    }
    match check.output {
        Output::Schema(_) | Output::NoContent => {}
        Output::Raw(_) | Output::Csv(_) | Output::Sse(_) | Output::Socket(_) => {
            return Err(fail(
                label,
                format!(
                    "idempotency cannot stand beside a {} output, whose response \
                     cannot be stored and replayed honestly; declare a schema or \
                     no-content output, or remove the idempotency declaration",
                    check.output.kind_name()
                ),
            ));
        }
    }
    if check.has_body && check.body_kind == BodyKind::Multipart {
        return Err(fail(
            label,
            "idempotency cannot stand beside a multipart body: an uploaded \
             file cannot be fingerprinted for replay; move the upload out of \
             the idempotent operation or remove the declaration"
                .into(),
        ));
    }
    if let Some(Schema::Object(fields)) = check.headers
        && fields
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("idempotency-key"))
    {
        return Err(fail(
            label,
            "input.headers declares \"idempotency-key\" again beside the \
             idempotency declaration; the framework reads the header itself, \
             so remove it from input.headers"
                .into(),
        ));
    }
    for status in [409u16, 422] {
        if check.success_status == status || check.error_statuses.contains(&status) {
            return Err(fail(
                label,
                format!(
                    "status {status} is declared beside idempotency, but the \
                     framework answers {status} itself for a duplicate key; \
                     remove the {status} declaration so the two cannot be \
                     confused"
                ),
            ));
        }
    }
    if declaration.retain_pending_ms == 0 {
        return Err(fail(
            label,
            "idempotency retainPendingMs is 0, so no claim would ever block a \
             duplicate; declare a pending lease longer than the handler can \
             run, such as 60000"
                .into(),
        ));
    }
    if declaration.max_stored_response_bytes == 0 {
        return Err(fail(
            label,
            "idempotency maxStoredResponseBytes is 0, so no response could \
             ever be stored for replay; declare the largest response worth \
             storing, or retainCompletedMs 0 for a concurrent guard only"
                .into(),
        ));
    }
    Ok(())
}

/// Whether the endpoint declares `idempotency-key` in its own
/// `input.headers`, handling the header itself (spec B-20).
pub(crate) fn declares_idempotency_key_header(headers: Option<&Schema>) -> bool {
    matches!(headers, Some(Schema::Object(fields))
        if fields.iter().any(|(name, _)| name.eq_ignore_ascii_case("idempotency-key")))
}

/// The fingerprint of one validated input: a hash of the canonical
/// encoding of params, query, body, and the declared headers
/// (spec B-22). `Err` names a value that cannot be encoded, which
/// the gate refuses rather than guessing.
pub(crate) fn fingerprint(method_name: &str, path: &str, input: &Input) -> Result<String, String> {
    let mut encoded = String::new();
    for (position, value) in [
        ("params", &input.params),
        ("query", &input.query),
        ("body", &input.body),
        ("headers", &input.headers),
    ] {
        encoded.push_str(position);
        encoded.push('=');
        encode_value(value, &mut encoded).map_err(|cause| format!("input.{position} {cause}"))?;
        encoded.push(';');
    }
    Ok(hash_parts(&[
        "idempotency-fingerprint",
        method_name,
        path,
        &encoded,
    ]))
}

fn encode_value(value: &Value, out: &mut String) -> Result<(), String> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                out.push_str(&format!("int:{integer}"));
            } else if let Some(unsigned) = number.as_u64() {
                out.push_str(&format!("int:{unsigned}"));
            } else {
                let float = number.as_f64().expect("a JSON number is numeric");
                if !float.is_finite() {
                    return Err(format!(
                        "carries the non-finite number {float}, which has no \
                         canonical encoding"
                    ));
                }
                // 1 and 1.0 are the same validated input.
                if float == float.trunc() && float.abs() < 9_007_199_254_740_992.0 {
                    out.push_str(&format!("int:{}", float as i64));
                } else {
                    out.push_str(&format!("float:{float:?}"));
                }
            }
        }
        Value::String(text) => {
            out.push_str(&format!("str:{}:", text.len()));
            out.push_str(text);
        }
        Value::Array(items) => {
            out.push_str(&format!("array:{}:[", items.len()));
            for item in items {
                encode_value(item, out)?;
                out.push(',');
            }
            out.push(']');
        }
        Value::Object(fields) => {
            let mut entries: Vec<(&String, &Value)> = fields.iter().collect();
            entries.sort_by(|a, b| a.0.cmp(b.0));
            out.push_str(&format!("object:{}:{{", entries.len()));
            for (name, field) in entries {
                out.push_str(&format!("{}:", name.len()));
                out.push_str(name);
                out.push('=');
                encode_value(field, out)?;
                out.push(',');
            }
            out.push('}');
        }
    }
    Ok(())
}
