use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use kamski_backend::{Auth, Endpoint, HandlerResult, Input, Router};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_validation::{Value, array, boolean, object, string};
use serde_json::json;

fn request(method: Method, path: &str) -> Request {
    Request {
        method,
        path: path.to_string(),
        query: String::new(),
        headers: Vec::new(),
        body: Vec::new(),
    }
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn who_endpoint(path: &str, who: &'static str) -> Endpoint {
    let mut builder = Endpoint::builder()
        .method("GET")
        .path(path)
        .public()
        .output(object(vec![("who", string())]));
    if let Some(rest) = path.split("[...").nth(1) {
        let name = rest.split(']').next().unwrap();
        builder = builder.params(object(vec![(name, array(string()))]));
    } else if let Some(param) = path.split('[').nth(1) {
        let name = param.split(']').next().unwrap();
        builder = builder.params(object(vec![(name, string())]));
    }
    builder
        .build(move |_, _| HandlerResult::value(json!({ "who": who })))
        .unwrap()
}

fn router_with(endpoints: Vec<Endpoint>) -> Router {
    let mut router = Router::new();
    for endpoint in endpoints {
        router.register(endpoint).unwrap();
    }
    router
}

#[test]
fn route_order_is_specificity_with_registration_tie_break() {
    // Parameter beats rest, whichever was registered first.
    for endpoints in [
        vec![
            who_endpoint("/files/[...path]", "rest"),
            who_endpoint("/files/[name]", "param"),
        ],
        vec![
            who_endpoint("/files/[name]", "param"),
            who_endpoint("/files/[...path]", "rest"),
        ],
    ] {
        let router = router_with(endpoints);
        let response = router.dispatch(&request(Method::Get, "/files/a"));
        assert_eq!(body_json(&response), json!({ "who": "param" }));
        let response = router.dispatch(&request(Method::Get, "/files/a/b"));
        assert_eq!(body_json(&response), json!({ "who": "rest" }));
        let response = router.dispatch(&request(Method::Get, "/files"));
        assert_eq!(body_json(&response), json!({ "who": "rest" }));
    }

    // An exact route beats a rest route matching zero segments.
    let router = router_with(vec![
        who_endpoint("/files/[...path]", "rest"),
        who_endpoint("/files", "exact"),
    ]);
    let response = router.dispatch(&request(Method::Get, "/files"));
    assert_eq!(body_json(&response), json!({ "who": "exact" }));

    // Segment by segment: a static second segment beats a static
    // third segment behind a parameter.
    let router = router_with(vec![
        who_endpoint("/a/[x]/c", "param-then-static"),
        Endpoint::builder()
            .method("GET")
            .path("/a/b/[y]")
            .public()
            .params(object(vec![("y", string())]))
            .output(object(vec![("who", string())]))
            .build(|_, _| HandlerResult::value(json!({ "who": "static-then-param" })))
            .unwrap(),
    ]);
    let response = router.dispatch(&request(Method::Get, "/a/b/c"));
    assert_eq!(body_json(&response), json!({ "who": "static-then-param" }));
    let response = router.dispatch(&request(Method::Get, "/a/z/c"));
    assert_eq!(body_json(&response), json!({ "who": "param-then-static" }));

    // Equally specific routes keep registration order as tie-break.
    let router = router_with(vec![
        who_endpoint("/users/[id]", "first"),
        who_endpoint("/users/[name]", "second"),
    ]);
    let response = router.dispatch(&request(Method::Get, "/users/42"));
    assert_eq!(body_json(&response), json!({ "who": "first" }));
    let router = router_with(vec![
        who_endpoint("/users/[name]", "second"),
        who_endpoint("/users/[id]", "first"),
    ]);
    let response = router.dispatch(&request(Method::Get, "/users/42"));
    assert_eq!(body_json(&response), json!({ "who": "second" }));
}

struct Stub {
    name: &'static str,
    provides: Vec<Capability>,
    requires: Vec<Capability>,
}

impl Stub {
    fn new(name: &'static str) -> Stub {
        Stub {
            name,
            provides: Vec::new(),
            requires: Vec::new(),
        }
    }

    fn provides(mut self, capability: Capability) -> Stub {
        self.provides.push(capability);
        self
    }

    fn requires(mut self, capability: Capability) -> Stub {
        self.requires.push(capability);
        self
    }

    fn boxed(self) -> Box<dyn Requirement> {
        Box::new(self)
    }
}

impl Requirement for Stub {
    fn name(&self) -> &str {
        self.name
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn requires(&self) -> &[Capability] {
        &self.requires
    }

    fn resolve(&self, _req: &Request, prior: &Prior<'_>) -> Result<Value, Response> {
        // A dependent requirement reads its dependency from `prior`
        // by capability; the value proves the lookup worked.
        let dependency = self
            .requires
            .first()
            .and_then(|capability| prior.get_capability(*capability))
            .cloned()
            .unwrap_or(Value::Null);
        Ok(json!({ "name": self.name, "dependency": dependency }))
    }
}

fn endpoint_with(requirements: Vec<Box<dyn Requirement>>) -> Result<Endpoint, String> {
    // A session-providing requirement declares its store scope.
    let store_scopes = requirements
        .iter()
        .filter(|r| r.provides().iter().any(|c| c.name == "session"))
        .map(|r| {
            kamski_backend::StoreScopeDeclaration::requirement(
                r.name(),
                "session",
                kamski_stores::Scope::Shared,
            )
        })
        .collect();
    Endpoint::builder()
        .method("POST")
        .path("/things")
        .requires(requirements)
        .store_scopes(store_scopes)
        .output(object(vec![
            ("by_name", string()),
            ("by_position", string()),
            ("by_capability", string()),
        ]))
        .build(|_, resolved| {
            HandlerResult::value(json!({
                "by_name": resolved.get("session").unwrap()["name"],
                "by_position": resolved[1]["name"],
                "by_capability": resolved
                    .get_capability(Capability::any("csrf"))
                    .unwrap()["dependency"]["name"],
            }))
        })
        .map_err(|error| error.to_string())
}

#[test]
fn handler_receives_resolved_by_name_position_and_capability() {
    let endpoint = endpoint_with(vec![
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .provides(Capability::new("csrf", 7))
            .boxed(),
    ])
    .unwrap();
    let router = router_with(vec![endpoint]);
    let response = router.dispatch(&request(Method::Post, "/things"));
    assert_eq!(response.status, 200);
    assert_eq!(
        body_json(&response),
        json!({
            "by_name": "session",
            "by_position": "csrf",
            "by_capability": "session",
        })
    );
}

#[test]
fn requirement_dependency_errors_are_declaration_errors() {
    // Missing provider.
    let error = endpoint_with(vec![
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .err()
    .expect("declaration must fail");
    assert!(error.starts_with("endpoint POST /things:"), "{error}");
    assert!(error.contains("no requirement declared"), "{error}");

    // Provider declared after the dependent requirement.
    let error = endpoint_with(vec![
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
    ])
    .err()
    .expect("declaration must fail");
    assert!(error.contains("declared after it"), "{error}");

    // Provider for a different instance.
    let error = endpoint_with(vec![
        Stub::new("session")
            .provides(Capability::new("session", 8))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .err()
    .expect("declaration must fail");
    assert!(error.contains("provides that instance"), "{error}");

    // Two providers of the same capability instance.
    let error = endpoint_with(vec![
        Stub::new("user-session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("admin-session")
            .provides(Capability::new("session", 7))
            .boxed(),
    ])
    .err()
    .expect("declaration must fail");
    assert!(error.contains("both provide"), "{error}");
}

#[test]
fn router_and_endpoint_are_send_and_sync_and_dispatch_concurrently() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<Router>();
    assert_send_sync::<Arc<Router>>();
    assert_send_sync::<Endpoint>();
    assert_send_sync::<Auth>();
    assert_send_sync::<Input>();
    assert_send_sync::<HandlerResult>();

    let calls = Arc::new(AtomicUsize::new(0));
    let handler_calls = Arc::clone(&calls);
    let router = Arc::new(router_with(vec![
        Endpoint::builder()
            .method("GET")
            .path("/count")
            .public()
            .output(object(vec![("ok", boolean())]))
            .build(move |_, _| {
                handler_calls.fetch_add(1, Ordering::SeqCst);
                HandlerResult::value(json!({ "ok": true }))
            })
            .unwrap(),
    ]));
    let threads: Vec<_> = (0..8)
        .map(|_| {
            let router = Arc::clone(&router);
            std::thread::spawn(move || router.dispatch(&request(Method::Get, "/count")).status)
        })
        .collect();
    for thread in threads {
        assert_eq!(thread.join().unwrap(), 200);
    }
    assert_eq!(calls.load(Ordering::SeqCst), 8);
}
