use kamski_backend::Router;
use kamski_core::{Method, Request, Response};
use kamski_example_halls::build_router;
use serde_json::{Value, json};

pub struct Client {
    pub router: Router,
}
impl Client {
    pub fn new() -> Self {
        Self {
            router: build_router().unwrap(),
        }
    }
    pub fn call(
        &self,
        method: Method,
        path: &str,
        headers: Vec<(String, String)>,
        body: Option<&str>,
    ) -> Response {
        let mut headers = headers;
        // Browser same-origin: CSRF checks Origin against Host.
        headers.push(("host".into(), "example.com".into()));
        headers.push(("origin".into(), "https://example.com".into()));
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

    pub fn login(&self, email: &str, password: &str) -> Response {
        self.call(
            Method::Post,
            "/api/login",
            vec![],
            Some(&json!({ "email": email, "password": password }).to_string()),
        )
    }

    pub fn session(&self, email: &str, password: &str) -> (String, String) {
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

    pub fn mina(&self) -> (String, String) {
        self.session("mina@example.com", "correct")
    }

    pub fn create_booking(&self, cookie: &str, csrf: Option<&str>, body: Value) -> Response {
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

    pub fn list_bookings(&self, cookie: &str) -> Response {
        self.call(
            Method::Get,
            "/api/bookings",
            vec![("cookie".into(), cookie.to_string())],
            None,
        )
    }
}

pub fn set_cookies(response: &Response) -> Vec<String> {
    response
        .headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .map(|(_, value)| value.clone())
        .collect()
}

pub fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

pub fn booking_body() -> Value {
    json!({
        "hallId": "hall-1",
        "date": "2028-02-29",
        "purpose": "choir practice",
        "slot": "morning",
    })
}
