//! Webhook signature verification and the socket upgrade check,
//! the two refusals that run before requirements (spec B-16/B-24).

use std::panic::{AssertUnwindSafe, catch_unwind};

use kamski_core::{Request, Response};

use crate::dispatch::Call;
use crate::types::WebhookVerify;
use crate::{Endpoint, Router};

impl Endpoint {
    pub(crate) fn verify_webhook(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        webhook: &crate::Webhook,
    ) -> Option<Response> {
        let refuse = || Some(Response::error(400, "webhook_signature_invalid"));
        let Some(signature) = req.header(&webhook.signature_header) else {
            return refuse();
        };
        if signature.is_empty() {
            return refuse();
        }
        let verify = WebhookVerify {
            raw_body: &req.body,
            signature,
            headers: req.headers.clone(),
            client_ip: call.ctx.client_ip(),
            request_id: &call.request_id,
        };
        match catch_unwind(AssertUnwindSafe(|| (webhook.verify)(&verify))) {
            Ok(true) => None,
            Ok(false) => refuse(),
            Err(_) => {
                router.report_error(
                    req,
                    call,
                    "webhook_verify_panic",
                    format!(
                        "webhook verify for {} {} panicked",
                        self.method_name, self.path
                    ),
                );
                refuse()
            }
        }
    }
}

pub(crate) fn socket_upgrade_refusal(req: &Request) -> Option<Response> {
    let connection_upgrade = req.header("connection").is_some_and(|value| {
        value
            .split(',')
            .any(|token| token.trim().eq_ignore_ascii_case("upgrade"))
    });
    let websocket = req
        .header("upgrade")
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("websocket"));
    let key = req
        .header("sec-websocket-key")
        .is_some_and(|value| !value.trim().is_empty());
    if !connection_upgrade || !websocket || !key {
        return Some(Response::error(426, "upgrade_required"));
    }
    if let Some(origin) = req.header("origin") {
        let authority = origin.split_once("://").map(|(_, rest)| rest);
        let host = req.header("host");
        let cross_origin = match (authority, host) {
            (Some(authority), Some(host)) => !authority.eq_ignore_ascii_case(host.trim()),
            _ => true,
        };
        if cross_origin {
            return Some(Response::error(403, "socket_origin_forbidden"));
        }
    }
    None
}
