//! Health answers, response finishing (request id, hooks,
//! observability), and error reporting for dispatch.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::Instant;

use kamski_core::{Method, Request, Response};
use kamski_validation::Map;
use serde_json::json;

use crate::Router;
use crate::dispatch::Call;
use crate::hooks::ErrorEvent;

impl Router {
    pub(crate) fn health_response(&self, req: &Request) -> Option<Response> {
        let health = self.health.as_ref()?;
        if req.method != Method::Get && req.method != Method::Head {
            return None;
        }
        if req.path == health.liveness_path {
            return Some(Response::json(200, &json!({ "status": "ok" })));
        }
        if req.path == health.readiness_path {
            let mut checks = Map::new();
            let mut ready = !self.is_shutting_down();
            for (name, check) in &health.checks {
                let passed = catch_unwind(AssertUnwindSafe(|| check())).unwrap_or(false);
                if !passed {
                    ready = false;
                }
                checks.insert(name.clone(), json!(if passed { "ok" } else { "failed" }));
            }
            let status = if ready { 200 } else { 503 };
            return Some(Response::json(
                status,
                &json!({
                    "status": if ready { "ok" } else { "unavailable" },
                    "checks": checks,
                }),
            ));
        }
        None
    }

    pub(crate) fn finish(
        &self,
        req: &Request,
        snap: &crate::RequestSnapshot,
        request_id: &str,
        mut response: Response,
        started: Instant,
    ) -> Response {
        // The request id is attached exactly once, whatever the
        // handler or a requirement sent (spec B-37).
        response
            .headers
            .retain(|(name, _)| !name.eq_ignore_ascii_case("x-request-id"));
        response
            .headers
            .push(("x-request-id".to_string(), request_id.to_string()));
        if req.method == Method::Head {
            response.body.clear();
        }
        if let Some(hook) = &self.hooks.on_response {
            let _ = catch_unwind(AssertUnwindSafe(|| hook(snap, &response)));
        }
        if let Some(sink) = &self.sink {
            let duration_ms = started.elapsed().as_secs_f64() * 1000.0;
            let status = response.status;
            let _ = catch_unwind(AssertUnwindSafe(|| {
                sink.count("http.requests", request_id);
                sink.observe("http.duration_ms", duration_ms, request_id);
                sink.trace("http.dispatch", request_id);
                if status >= 500 {
                    sink.log(
                        "warn",
                        &format!("{} {} answered {status}", req.method.as_str(), req.path),
                        request_id,
                    );
                }
            }));
        }
        response
    }

    pub(crate) fn fire_on_request(&self, snap: &crate::RequestSnapshot) {
        if let Some(hook) = &self.hooks.on_request {
            let _ = catch_unwind(AssertUnwindSafe(|| hook(snap)));
        }
    }

    pub(crate) fn report_error(
        &self,
        req: &Request,
        call: &Call<'_>,
        kind: &'static str,
        message: String,
    ) {
        if let Some(hook) = &self.hooks.on_error {
            let event = ErrorEvent {
                kind,
                message,
                method: req.method,
                path: req.path.clone(),
                request_id: call.request_id.clone(),
            };
            let _ = catch_unwind(AssertUnwindSafe(|| hook(&event)));
        }
    }
}
