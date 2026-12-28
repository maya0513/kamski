//! Dispatch, in the one fixed order of spec B-46:
//!
//! 0. request id resolution, hooks snapshot
//! 1. health (liveness/readiness), before endpoints
//! 2. route match; no path match is fallthrough or a JSON 404
//! 3. CORS preflight, answered from declarations alone
//! 4. actual-request CORS allowlist check
//! 5. body cap (413), before webhook verification
//! 6. webhook signature verification (uniform 400), then media type
//! 7. socket upgrade check (426) and cross-origin refusal
//! 8. requirements, in declaration order
//! 9. media type (415) for non-webhook bodies
//! 10. input validation, all positions combined into one 400
//! 11. idempotency key checks and replay, then the rate-limit gate,
//!     then the idempotency claim (a replay consumes no limit, and
//!     a rate-limit denial holds no claim)
//! 12. handler (panic is a 500 reported through onError)
//! 13. output and declared-header validation (failure is a 500),
//!     then the rate-limit failure/reset accounting and the
//!     idempotency completion or release
//! 14. CORS stamping, request id, hooks, observability
//!
//! Cookies a requirement resolved with (`setCookies`, for example a
//! sliding-session renewal) attach to every response from the
//! requirement step onward — requirement errors, validation and
//! gate refusals, direct handler responses, declared errors, and
//! 500s alike — ahead of any cookies the handler itself sends, so a
//! renewal precedes a clearing cookie (spec A-01/A-07).

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::Instant;

use kamski_core::{ParamValue, Prior, Request, Resolved, ResolvedValue, Response};
use kamski_validation::Value;
use serde_json::json;

use crate::body::media_type_accepted;
use crate::cors::{CorsVerdict, actual_request_verdict, is_preflight, stamp};
use crate::dispatch_cookies::{attach_set_cookies, resolved_set_cookies};
use crate::dispatch_guard::socket_upgrade_refusal;
use crate::hooks::{DispatchContext, generate_request_id, snapshot, valid_request_id};
use crate::types::{Auth, Output};
use crate::{Endpoint, Router};

const MAX_ISSUES: usize = 100;

pub(crate) struct Call<'a> {
    pub ctx: &'a DispatchContext,
    pub request_id: String,
}

/// How a handler response settled, for the accounting after it
/// (spec B-17/B-21): a declared error records into failures rate
/// limits and replays under idempotency; any other failure does
/// neither.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HandlerOutcome {
    Success,
    DeclaredError,
    Failure,
}

impl Router {
    pub fn dispatch(&self, req: &Request) -> Response {
        self.dispatch_with_context(req, &DispatchContext::new())
    }

    pub fn dispatch_with_context(&self, req: &Request, ctx: &DispatchContext) -> Response {
        self.dispatch_inner(req, ctx, false)
            .expect("non-fallthrough dispatch always answers")
    }

    /// Fallthrough dispatch (spec B-03): a path no endpoint binds
    /// returns `None` for the caller (the frontend runtime) and fires
    /// no hooks; a bound path with an unbound method answers the JSON
    /// 404 and does notify.
    pub fn dispatch_fallthrough(&self, req: &Request, ctx: &DispatchContext) -> Option<Response> {
        self.dispatch_inner(req, ctx, true)
    }

    fn dispatch_inner(
        &self,
        req: &Request,
        ctx: &DispatchContext,
        fallthrough: bool,
    ) -> Option<Response> {
        let started = Instant::now();
        let request_id = self.resolve_request_id(req, ctx);
        let call = Call {
            ctx,
            request_id: request_id.clone(),
        };
        let snap = snapshot(req, ctx, &request_id);

        // Health answers before endpoints and before fallthrough.
        if let Some(response) = self.health_response(req) {
            return Some(self.finish(req, &snap, &request_id, response, started));
        }

        let path_bound = self
            .endpoints
            .iter()
            .any(|e| e.pattern.match_path(&req.path).is_some());
        if fallthrough && !path_bound && !is_preflight(req) {
            return None;
        }
        self.fire_on_request(&snap);

        let response = if is_preflight(req) {
            self.preflight(req)
        } else {
            match self.match_endpoint(req) {
                Some((endpoint, params)) => endpoint.dispatch(self, req, params, &call),
                None => Response::error(404, "not_found"),
            }
        };
        Some(self.finish(req, &snap, &request_id, response, started))
    }

    fn match_endpoint(&self, req: &Request) -> Option<(&Endpoint, Vec<(String, ParamValue)>)> {
        for endpoint in &self.endpoints {
            if endpoint.method != req.method {
                continue;
            }
            if let Some(params) = endpoint.pattern.match_path(&req.path) {
                return Some((endpoint, params));
            }
        }
        None
    }

    fn resolve_request_id(&self, req: &Request, ctx: &DispatchContext) -> String {
        if let Some(id) = &ctx.request_id {
            return id.clone();
        }
        if let Some(incoming) = req.header("x-request-id")
            && valid_request_id(incoming)
        {
            return incoming.to_string();
        }
        if let Some(generator) = &self.request_id_generator {
            let generated = catch_unwind(AssertUnwindSafe(|| generator()));
            if let Ok(generated) = generated
                && valid_request_id(&generated)
            {
                return generated;
            }
        }
        generate_request_id()
    }
}

impl Endpoint {
    fn dispatch(
        &self,
        router: &Router,
        req: &Request,
        params: Vec<(String, ParamValue)>,
        call: &Call<'_>,
    ) -> Response {
        // Actual-request CORS: an undeclared cross-origin caller is
        // refused before anything runs (spec B-28).
        let cors_headers = match actual_request_verdict(self, req) {
            CorsVerdict::None => Vec::new(),
            CorsVerdict::Allow(headers) => headers,
            CorsVerdict::Forbidden => return Response::error(403, "cors_forbidden"),
        };
        let mut response = self.dispatch_inner(router, req, params, call);
        if !cors_headers.is_empty() {
            stamp(&mut response, cors_headers);
        }
        response
    }

    fn dispatch_inner(
        &self,
        router: &Router,
        req: &Request,
        params: Vec<(String, ParamValue)>,
        call: &Call<'_>,
    ) -> Response {
        // Body cap, measured on the decoded size as well as the raw
        // size, before webhook verification (spec B-07/B-24).
        if self.body.is_some() && self.body_too_large(req) {
            return Response::error(413, "payload_too_large");
        }

        // Webhook verification precedes the media-type check and all
        // parsing; every failure is the same 400 (spec B-24).
        if let Some(webhook) = &self.webhook
            && let Some(response) = self.verify_webhook(router, req, call, webhook)
        {
            return response;
        }

        // Socket upgrade判定 (spec B-16): no upgrade is a 426, a
        // cross-origin upgrade is refused before accept.
        if matches!(self.output, Output::Socket(_))
            && let Some(response) = socket_upgrade_refusal(req)
        {
            return response;
        }

        let mut resolved: Vec<ResolvedValue> = Vec::new();
        let mut set_cookies: Vec<String> = Vec::new();
        if let Auth::Requires(requirements) = &self.auth {
            for requirement in requirements {
                let prior = Prior::new(&resolved);
                let outcome = catch_unwind(AssertUnwindSafe(|| requirement.resolve(req, &prior)));
                match outcome {
                    Ok(Ok(value)) => {
                        match resolved_set_cookies(&value) {
                            Ok(cookies) => {
                                for cookie in cookies {
                                    if !set_cookies.contains(&cookie) {
                                        set_cookies.push(cookie);
                                    }
                                }
                            }
                            Err(cause) => {
                                router.report_error(
                                    req,
                                    call,
                                    "requirement_cookies_failed",
                                    format!(
                                        "requirement {:?} on {} {} {cause}",
                                        requirement.name(),
                                        self.method_name,
                                        self.path
                                    ),
                                );
                                return attach_set_cookies(
                                    Response::error(500, "internal_error"),
                                    &set_cookies,
                                );
                            }
                        }
                        resolved.push(ResolvedValue::new(
                            requirement.name(),
                            requirement.provides().to_vec(),
                            value,
                        ));
                    }
                    Ok(Err(response)) => return attach_set_cookies(response, &set_cookies),
                    Err(_) => {
                        router.report_error(
                            req,
                            call,
                            "requirement_panic",
                            format!("requirement {:?} panicked", requirement.name()),
                        );
                        return attach_set_cookies(
                            Response::error(500, "internal_error"),
                            &set_cookies,
                        );
                    }
                }
            }
        }
        let resolved = Resolved::new(resolved);

        // Media type, strictly, after requirements for ordinary
        // endpoints and after verification for webhooks (B-24).
        let media = if self.body.is_some() {
            let declared = self.webhook.as_ref().map(|w| w.content_type.as_str());
            match media_type_accepted(self.body_kind, declared, req.header("content-type")) {
                Some(media) => Some(media),
                None => {
                    return attach_set_cookies(
                        Response::error(415, "unsupported_media_type"),
                        &set_cookies,
                    );
                }
            }
        } else {
            None
        };

        let (input, issues) = self.validate_input(req, params, media.as_ref(), call);
        if !issues.is_empty() {
            let issues: Vec<Value> = issues
                .into_iter()
                .take(MAX_ISSUES)
                .map(|issue| serde_json::to_value(issue).unwrap_or(Value::Null))
                .collect();
            return attach_set_cookies(
                Response::json(
                    400,
                    &json!({ "error": "validation_failed", "issues": issues }),
                ),
                &set_cookies,
            );
        }

        // Position 11 (spec B-46): idempotency replay, then the
        // rate-limit gate, then the idempotency claim.
        let pending = match self.idempotency_precheck(router, req, call, &input, &resolved) {
            Ok(pending) => pending,
            Err(response) => return attach_set_cookies(response, &set_cookies),
        };
        let rate_gate = match self.rate_gate(router, req, call, &input, &resolved) {
            Ok(gate) => gate,
            Err(response) => return attach_set_cookies(response, &set_cookies),
        };
        let claim = match pending {
            Some(pending) => match self.idempotency_claim(router, req, call, pending) {
                Ok(claim) => Some(claim),
                Err(response) => return attach_set_cookies(response, &set_cookies),
            },
            None => None,
        };

        let outcome = catch_unwind(AssertUnwindSafe(|| (self.handler)(&input, &resolved)));
        let (response, outcome) = match outcome {
            Ok(result) => {
                match catch_unwind(AssertUnwindSafe(|| self.respond(router, req, call, result))) {
                    Ok(rendered) => rendered,
                    Err(_) => {
                        router.report_error(
                            req,
                            call,
                            "response_panic",
                            format!(
                                "rendering the response for {} {} panicked",
                                self.method_name, self.path
                            ),
                        );
                        (
                            Response::error(500, "internal_error"),
                            HandlerOutcome::Failure,
                        )
                    }
                }
            }
            Err(_) => {
                router.report_error(
                    req,
                    call,
                    "handler_panic",
                    format!("handler for {} {} panicked", self.method_name, self.path),
                );
                (
                    Response::error(500, "internal_error"),
                    HandlerOutcome::Failure,
                )
            }
        };
        // Accounting after the response is decided, before the
        // requirement cookies attach, so a stored replay never
        // carries them (spec B-17/B-21).
        self.rate_finish(router, req, call, &rate_gate, outcome);
        if let Some(claim) = &claim {
            self.idempotency_finish(router, req, call, claim, outcome, &response);
        }
        attach_set_cookies(response, &set_cookies)
    }

    fn body_too_large(&self, req: &Request) -> bool {
        if req.body.len() > self.max_body_bytes {
            return true;
        }
        if let Some(declared) = req
            .header("content-length")
            .and_then(|value| value.trim().parse::<usize>().ok())
            && declared > self.max_body_bytes
        {
            return true;
        }
        // Invalid UTF-8 expands when decoded with replacement
        // characters; the cap measures the decoded size (B-07).
        String::from_utf8_lossy(&req.body).len() > self.max_body_bytes
    }
}
