use kamski_backend::Router;
use kamski_core::{Method, Request, Response};
use kamski_example_halls::{build_router, build_router_with_ttl};
use serde_json::{Value, json};

struct Client {
    router: Router,
}
impl Client {
    fn new() -> Self {
        Self {
            router: build_router().unwrap(),
        }
    }
    fn call(
        &self,
        method: Method,
        path: &str,
        headers: Vec<(String, String)>,
        body: Option<&str>,
    ) -> Response {
        let mut headers = headers;
        let body = match body {
            Some(body) => {
                headers.push(("content-type".into(), "application/json".into()));
                body.as_bytes().to_vec()
            }
            None => Vec::new(),
        };
        self.router.dispatch(&Request {
            method,
            path: path.to_string(),
            query: String::new(),
            headers,
            body,
        })
    }

    fn login(&self, email: &str, password: &str) -> Response {
        self.call(
            Method::Post,
            "/api/login",
            vec![],
            Some(&json!({ "email": email, "password": password }).to_string()),
        )
    }

    fn session(&self, email: &str, password: &str) -> (String, String) {
        let response = self.login(email, password);
        assert_eq!(response.status, 200, "login for {email}");
        let cookies = set_cookies(&response);
        let session = cookies
            .iter()
            .find(|c| c.starts_with("community_halls_session="))
            .expect("session cookie");
        let csrf = cookies
            .iter()
            .find(|c| c.starts_with("kamski_csrf="))
            .expect("csrf cookie");
        let pair = session.split(';').next().unwrap().to_string();
        let token = csrf
            .split(';')
            .next()
            .unwrap()
            .split_once('=')
            .unwrap()
            .1
            .to_string();
        (pair, token)
    }

    fn mina(&self) -> (String, String) {
        self.session("mina@example.com", "correct")
    }

    fn create_booking(&self, cookie: &str, csrf: Option<&str>, body: Value) -> Response {
        let mut headers = vec![("cookie".into(), cookie.to_string())];
        if let Some(csrf) = csrf {
            headers.push(("x-csrf-token".into(), csrf.to_string()));
        }
        self.call(
            Method::Post,
            "/api/bookings",
            headers,
            Some(&body.to_string()),
        )
    }

    fn list_bookings(&self, cookie: &str) -> Response {
        self.call(
            Method::Get,
            "/api/bookings",
            vec![("cookie".into(), cookie.to_string())],
            None,
        )
    }
}

fn set_cookies(response: &Response) -> Vec<String> {
    response
        .headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .map(|(_, value)| value.clone())
        .collect()
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn booking_body() -> Value {
    json!({
        "hallId": "hall-1",
        "date": "2028-02-29",
        "purpose": "choir practice",
        "slot": "morning",
    })
}

#[test]
fn halls_are_public_and_unknown_routes_are_json_404() {
    let client = Client::new();
    let response = client.call(Method::Get, "/api/halls", vec![], None);
    assert_eq!(response.status, 200);
    let halls = body_json(&response)["halls"].as_array().unwrap().clone();
    assert_eq!(halls.len(), 2);
    let keys: Vec<&str> = halls[0]
        .as_object()
        .unwrap()
        .keys()
        .map(|k| k.as_str())
        .collect();
    assert_eq!(keys.len(), 4);
    for key in ["id", "name", "capacity", "equipment"] {
        assert!(keys.contains(&key), "missing {key}");
    }

    for (method, path) in [(Method::Get, "/nope"), (Method::Delete, "/api/halls")] {
        let response = client.call(method, path, vec![], None);
        assert_eq!(response.status, 404);
        assert_eq!(body_json(&response), json!({ "error": "not_found" }));
    }
}

#[test]
fn login_success_sets_session_and_csrf_cookies() {
    let client = Client::new();
    let response = client.login("mina@example.com", "correct");
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "name": "Mina" }));
    let cookies = set_cookies(&response);
    assert_eq!(cookies.len(), 2);
    let session = cookies
        .iter()
        .find(|c| c.starts_with("community_halls_session="))
        .unwrap();
    for attribute in [
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        "Secure",
        "Max-Age=3600",
    ] {
        assert!(session.contains(attribute), "{session} missing {attribute}");
    }
    let csrf = cookies
        .iter()
        .find(|c| c.starts_with("kamski_csrf="))
        .unwrap();
    assert!(!csrf.contains("HttpOnly"), "{csrf}");
}

#[test]
fn login_failure_does_not_distinguish_password_from_unknown_email() {
    let client = Client::new();
    let wrong_password = client.login("mina@example.com", "wrong");
    let unknown_email = client.login("nobody@example.com", "correct");
    for response in [&wrong_password, &unknown_email] {
        assert_eq!(response.status, 401);
        assert_eq!(
            body_json(response),
            json!({ "error": "invalid_credentials" })
        );
        assert!(set_cookies(response).is_empty());
    }
    assert_eq!(wrong_password.body, unknown_email.body);
}

#[test]
fn login_with_a_malformed_email_is_a_validation_error() {
    let client = Client::new();
    let response = client.login("mina", "correct");
    assert_eq!(response.status, 400);
    let body = body_json(&response);
    assert_eq!(body["error"], json!("validation_failed"));
    assert_eq!(body["issues"][0]["path"], json!(["body", "email"]));
}

#[test]
fn bookings_require_a_session_and_list_only_own_bookings() {
    let client = Client::new();
    let response = client.call(Method::Get, "/api/bookings", vec![], None);
    assert_eq!(response.status, 401);
    assert_eq!(body_json(&response), json!({ "error": "unauthorized" }));

    let (mina_cookie, mina_csrf) = client.mina();
    let created = client.create_booking(&mina_cookie, Some(&mina_csrf), booking_body());
    assert_eq!(created.status, 201);

    let (aya_cookie, _) = client.session("aya@example.com", "correct-too");
    let response = client.list_bookings(&aya_cookie);
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "bookings": [] }));
}

#[test]
fn vertical_slice_login_csrf_create_then_list() {
    let client = Client::new();
    let (cookie, csrf) = client.mina();

    let response = client.create_booking(&cookie, Some(&csrf), booking_body());
    assert_eq!(response.status, 201);
    let booking = body_json(&response);
    assert_eq!(booking["hallId"], json!("hall-1"));
    assert_eq!(booking["date"], json!("2028-02-29"));
    assert_eq!(booking["slot"], json!("morning"));
    assert_eq!(booking["status"], json!("confirmed"));
    assert!(booking["id"].as_str().is_some_and(|id| !id.is_empty()));
    assert!(booking.get("userId").is_none(), "userId must be stripped");

    let response = client.list_bookings(&cookie);
    assert_eq!(response.status, 200);
    let bookings = body_json(&response)["bookings"].as_array().unwrap().clone();
    assert_eq!(bookings.len(), 1);
    assert_eq!(bookings[0]["id"], booking["id"]);

    let response = client.create_booking(&cookie, Some(&csrf), booking_body());
    assert_eq!(response.status, 409);
    assert_eq!(body_json(&response), json!({ "error": "slot_taken" }));

    let mut body = booking_body();
    body["hallId"] = json!("hall-unknown");
    body["slot"] = json!("evening");
    let response = client.create_booking(&cookie, Some(&csrf), body);
    assert_eq!(response.status, 404);
    assert_eq!(body_json(&response), json!({ "error": "hall_not_found" }));
}

#[test]
fn csrf_is_required_and_bound_to_the_session() {
    let client = Client::new();
    let (cookie, _csrf) = client.mina();
    let response = client.create_booking(&cookie, None, booking_body());
    assert_eq!(response.status, 403);
    assert_eq!(body_json(&response), json!({ "error": "csrf_failed" }));

    let (_aya_cookie, aya_csrf) = client.session("aya@example.com", "correct-too");
    let response = client.create_booking(&cookie, Some(&aya_csrf), booking_body());
    assert_eq!(response.status, 403);
    assert_eq!(body_json(&response), json!({ "error": "csrf_failed" }));

    let response = client.list_bookings(&cookie);
    assert_eq!(body_json(&response), json!({ "bookings": [] }));
}

#[test]
fn booking_input_validation_reports_each_field() {
    let client = Client::new();
    let (cookie, csrf) = client.mina();

    let mut body = booking_body();
    body["date"] = json!("2027-02-29");
    let response = client.create_booking(&cookie, Some(&csrf), body);
    assert_eq!(response.status, 400);
    let issues = body_json(&response)["issues"].as_array().unwrap().clone();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0]["path"], json!(["body", "date"]));
    assert_eq!(issues[0]["code"], json!("invalid_date"));

    let mut body = booking_body();
    body["slot"] = json!("night");
    let response = client.create_booking(&cookie, Some(&csrf), body);
    assert_eq!(response.status, 400);
    let issues = body_json(&response)["issues"].as_array().unwrap().clone();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0]["path"], json!(["body", "slot"]));
    assert_eq!(issues[0]["code"], json!("no_union_match"));

    let response = client.call(
        Method::Post,
        "/api/bookings",
        vec![
            ("cookie".into(), cookie.clone()),
            ("x-csrf-token".into(), csrf.clone()),
        ],
        Some("{\"purpose\":\"\",\"slot\":\"morning\",\"date\":\"2028-02-29\",\"hallId\":\"\"}"),
    );
    assert_eq!(response.status, 400);
    let issues = body_json(&response)["issues"].as_array().unwrap().clone();
    assert_eq!(issues.len(), 2);
    assert_eq!(issues[0]["path"], json!(["body", "hallId"]));
    assert_eq!(issues[1]["path"], json!(["body", "purpose"]));
}

#[test]
fn undeclared_body_keys_are_stripped() {
    let client = Client::new();
    let (cookie, csrf) = client.mina();
    let mut body = booking_body();
    body["admin"] = json!(true);
    let response = client.create_booking(&cookie, Some(&csrf), body);
    assert_eq!(response.status, 201);
    assert!(body_json(&response).get("admin").is_none());
    let response = client.list_bookings(&cookie);
    assert!(body_json(&response)["bookings"][0].get("admin").is_none());
}

#[test]
fn malformed_bodies_are_rejected_by_kind() {
    let client = Client::new();
    let (cookie, csrf) = client.mina();
    let headers = vec![
        ("cookie".into(), cookie.clone()),
        ("x-csrf-token".into(), csrf.clone()),
    ];

    let response = client.call(
        Method::Post,
        "/api/bookings",
        headers.clone(),
        Some("{broken json"),
    );
    assert_eq!(response.status, 400);
    let issues = body_json(&response)["issues"].as_array().unwrap().clone();
    assert_eq!(issues[0]["path"], json!(["body"]));
    assert_eq!(issues[0]["code"], json!("invalid_json"));

    let mut req_headers = headers.clone();
    req_headers.retain(|(name, _)| name != "content-type");
    let response = client.router.dispatch(&Request {
        method: Method::Post,
        path: "/api/bookings".into(),
        query: String::new(),
        headers: req_headers,
        body: booking_body().to_string().into_bytes(),
    });
    assert_eq!(response.status, 415);

    let response = client.call(Method::Post, "/api/bookings", headers, Some(""));
    assert_eq!(response.status, 400);
    let issues = body_json(&response)["issues"].as_array().unwrap().clone();
    assert_eq!(issues[0]["path"], json!(["body"]));
    assert_eq!(issues[0]["code"], json!("not_an_object"));
}

#[test]
fn logout_clears_cookies_and_revokes_the_session() {
    let client = Client::new();
    let (cookie, csrf) = client.mina();
    let response = client.call(
        Method::Post,
        "/api/logout",
        vec![
            ("cookie".into(), cookie.clone()),
            ("x-csrf-token".into(), csrf),
        ],
        None,
    );
    assert_eq!(response.status, 200);
    let cookies = set_cookies(&response);
    assert_eq!(cookies.len(), 2);
    assert!(
        cookies.iter().all(|c| c.contains("Max-Age=0")),
        "{cookies:?}"
    );

    let response = client.list_bookings(&cookie);
    assert_eq!(response.status, 401);
}

#[test]
fn tampered_signature_and_expired_session_are_unauthorized() {
    let client = Client::new();
    let (cookie, _csrf) = client.mina();
    let mut tampered = cookie.clone();
    let last = tampered.pop().unwrap();
    tampered.push(if last == 'a' { 'b' } else { 'a' });
    let response = client.list_bookings(&tampered);
    assert_eq!(response.status, 401);
    assert_eq!(body_json(&response), json!({ "error": "unauthorized" }));

    let expiring = Client {
        router: build_router_with_ttl(Some(0)).unwrap(),
    };
    let (cookie, _csrf) = expiring.mina();
    let response = expiring.list_bookings(&cookie);
    assert_eq!(response.status, 401);
}
