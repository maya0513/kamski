//! CORS runtime (spec B-26..B-29): preflight answered from the
//! declarations without running a handler or requirement, actual
//! requests checked against the allowlist before the handler, and
//! allow headers/methods derived from the declarations. `Origin` is
//! supplied by the browser and is not authentication.

use kamski_core::{Method, Request, Response};

use crate::declare_more::parse_origin;
use crate::{Endpoint, Router};

const SAFELISTED_REQUEST_HEADERS: [&str; 4] = [
    "accept",
    "accept-language",
    "content-language",
    "content-type",
];

impl Endpoint {
    /// Request headers a cross-origin caller may send, derived from
    /// the declaration: the body content type, declared input
    /// headers, and declared requirement header parameters
    /// (spec B-26).
    pub(crate) fn derived_request_headers(&self) -> Vec<String> {
        let mut headers = Vec::new();
        if self.body.is_some() {
            headers.push("content-type".to_string());
        }
        if let Some(kamski_validation::Schema::Object(fields)) = &self.headers {
            for (name, _) in fields {
                headers.push(name.to_ascii_lowercase());
            }
        }
        for name in &self.requirement_headers {
            if !headers.contains(name) {
                headers.push(name.clone());
            }
        }
        if self.idempotency.is_some() {
            headers.push("idempotency-key".to_string());
        }
        headers
    }
}

pub(crate) fn is_preflight(req: &Request) -> bool {
    req.method == Method::Options
        && req.header("origin").is_some()
        && req.header("access-control-request-method").is_some()
}

fn normalized_origin(req: &Request) -> Option<String> {
    parse_origin(req.header("origin")?).ok()
}

/// Whether the Origin names this server itself (authority equal to
/// the Host header), in which case the request is same-origin and
/// CORS does not apply (spec B-28).
fn same_origin(req: &Request, origin: &str) -> bool {
    let Some(host) = req.header("host") else {
        return false;
    };
    let Some((scheme, authority)) = origin.split_once("://") else {
        return false;
    };
    let host = host.trim();
    let host = match scheme {
        "https" => host.strip_suffix(":443").unwrap_or(host),
        "http" => host.strip_suffix(":80").unwrap_or(host),
        _ => host,
    };
    authority.eq_ignore_ascii_case(host)
}

impl Router {
    /// Answer a preflight from the path's declarations, or refuse it.
    /// No handler, requirement, or rate limit runs (spec B-27).
    pub(crate) fn preflight(&self, req: &Request) -> Response {
        let forbidden = || Response::error(403, "cors_forbidden");
        let Some(origin) = normalized_origin(req) else {
            return forbidden();
        };
        let Some(requested_method) = req
            .header("access-control-request-method")
            .and_then(|m| Method::parse(&m.trim().to_ascii_uppercase()))
        else {
            return forbidden();
        };
        let path_endpoints: Vec<&Endpoint> = self
            .endpoints
            .iter()
            .filter(|e| e.pattern.match_path(&req.path).is_some())
            .collect();
        let allowing: Vec<&Endpoint> = path_endpoints
            .iter()
            .copied()
            .filter(|e| e.cors.as_ref().is_some_and(|cors| cors.allows(&origin)))
            .collect();
        let Some(target) = allowing.iter().find(|e| e.method == requested_method) else {
            return forbidden();
        };
        let mut allow_headers: Vec<String> = Vec::new();
        for endpoint in &allowing {
            for header in endpoint.derived_request_headers() {
                if !allow_headers.contains(&header) {
                    allow_headers.push(header);
                }
            }
        }
        if let Some(requested) = req.header("access-control-request-headers") {
            for header in requested.split(',') {
                let header = header.trim().to_ascii_lowercase();
                if header.is_empty() {
                    continue;
                }
                if !allow_headers.contains(&header)
                    && !SAFELISTED_REQUEST_HEADERS.contains(&header.as_str())
                {
                    return forbidden();
                }
            }
        }
        let cors = target
            .cors
            .as_ref()
            .expect("allowing endpoints declare cors");
        let mut response = Response::no_content(204);
        response.headers.push((
            "access-control-allow-origin".to_string(),
            if cors.is_wildcard() {
                "*".to_string()
            } else {
                origin
            },
        ));
        let methods: Vec<&str> = allowing.iter().map(|e| e.method.as_str()).collect();
        response.headers.push((
            "access-control-allow-methods".to_string(),
            methods.join(", "),
        ));
        if !allow_headers.is_empty() {
            response.headers.push((
                "access-control-allow-headers".to_string(),
                allow_headers.join(", "),
            ));
        }
        if cors.credentials {
            response.headers.push((
                "access-control-allow-credentials".to_string(),
                "true".to_string(),
            ));
        }
        if let Some(max_age) = cors.max_age {
            response
                .headers
                .push(("access-control-max-age".to_string(), max_age.to_string()));
        }
        response.headers.push((
            "vary".to_string(),
            "Origin, Access-Control-Request-Method, Access-Control-Request-Headers".to_string(),
        ));
        response
    }
}

/// The CORS verdict for an actual request to `endpoint`.
pub(crate) enum CorsVerdict {
    /// No CORS headers: no declaration, no Origin, or same-origin.
    None,
    /// Run, and stamp these headers on the response either way.
    Allow(Vec<(String, String)>),
    /// Refuse before the handler (spec B-28).
    Forbidden,
}

pub(crate) fn actual_request_verdict(endpoint: &Endpoint, req: &Request) -> CorsVerdict {
    let Some(cors) = &endpoint.cors else {
        return CorsVerdict::None;
    };
    if req.header("origin").is_none() {
        return CorsVerdict::None;
    }
    let Some(origin) = normalized_origin(req) else {
        return CorsVerdict::Forbidden;
    };
    if same_origin(req, &origin) {
        return CorsVerdict::None;
    }
    if !cors.allows(&origin) {
        return CorsVerdict::Forbidden;
    }
    let mut headers = vec![(
        "access-control-allow-origin".to_string(),
        if cors.is_wildcard() {
            "*".to_string()
        } else {
            origin
        },
    )];
    if cors.credentials {
        headers.push((
            "access-control-allow-credentials".to_string(),
            "true".to_string(),
        ));
    }
    if !cors.expose_headers.is_empty() {
        headers.push((
            "access-control-expose-headers".to_string(),
            cors.expose_headers.join(", "),
        ));
    }
    CorsVerdict::Allow(headers)
}

/// Stamp CORS headers and merge `Vary: Origin` without duplicating a
/// token the response already varies on (spec B-28).
pub(crate) fn stamp(response: &mut Response, headers: Vec<(String, String)>) {
    response.headers.extend(headers);
    let mut vary: Vec<String> = Vec::new();
    response.headers.retain(|(name, value)| {
        if name.eq_ignore_ascii_case("vary") {
            for token in value.split(',') {
                let token = token.trim().to_string();
                if !token.is_empty() && !vary.iter().any(|t| t.eq_ignore_ascii_case(&token)) {
                    vary.push(token);
                }
            }
            false
        } else {
            true
        }
    });
    if !vary.iter().any(|t| t.eq_ignore_ascii_case("origin")) {
        vary.push("Origin".to_string());
    }
    response.headers.push(("vary".to_string(), vary.join(", ")));
}
