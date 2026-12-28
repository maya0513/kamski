use kamski_backend::{
    Cors, CsvColumn, CsvOutput, Endpoint, HandlerResult, Router, SocketDirection, SocketOutput,
    SseEvent, SseOutput, validate_socket_message,
};
use kamski_core::{Method, Request, Response};
use kamski_validation::{Value, number, object, optional, string};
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

#[test]
fn raw_and_csv_outputs_are_checked_and_escaped() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/raw")
                .public()
                .output_raw(vec!["text/plain; charset=utf-8"])
                .build(|_, _| HandlerResult::raw("text/plain; charset=utf-8", b"hi".to_vec()))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/raw-bad")
                .public()
                .output_raw(vec!["text/plain"])
                .build(|_, _| HandlerResult::raw("application/json", b"{}".to_vec()))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/csv")
                .public()
                .output_csv(CsvOutput {
                    columns: vec![
                        CsvColumn::field("actor_id"),
                        CsvColumn::field("note"),
                        CsvColumn::field("count"),
                    ],
                    filename: "レポート.csv".to_string(),
                })
                .build(|_, _| {
                    HandlerResult::csv(vec![
                        json!({ "actor_id": "a1", "note": "=SUM(A1:A2)", "count": -3 }),
                        json!({ "actor_id": "a,2", "note": "say \"hi\"", "count": 2 }),
                    ])
                })
                .unwrap(),
        )
        .unwrap();
    assert_eq!(router.dispatch(&request(Method::Get, "/raw")).status, 200);
    assert_eq!(
        router.dispatch(&request(Method::Get, "/raw-bad")).status,
        500
    );
    let response = router.dispatch(&request(Method::Get, "/csv"));
    assert_eq!(
        response.header("content-type"),
        Some("text/csv; charset=utf-8")
    );
    let disposition = response.header("content-disposition").unwrap().to_string();
    assert!(disposition.contains("filename*=UTF-8''"), "{disposition}");
    assert_eq!(
        String::from_utf8(response.body).unwrap(),
        "actor_id,note,count\na1,'=SUM(A1:A2),-3\n\"a,2\",\"say \"\"hi\"\"\",2\n"
    );
}

#[test]
fn sse_events_encode_and_drop_invalid_ones() {
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let mut router = Router::new();
    let sink = errors.clone();
    router.on_error(move |event| sink.lock().unwrap().push(event.kind));
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/events")
                .public()
                .output_sse(SseOutput {
                    events: vec![
                        ("tick".to_string(), number().int().unwrap()),
                        ("note".to_string(), optional(string())),
                    ],
                    error_schema: Some(object(vec![("message", string())])),
                })
                .cors(Cors::new(vec!["https://partner.example"]))
                .build(|_, _| HandlerResult::Sse {
                    events: vec![
                        SseEvent::new("tick", json!(1))
                            .id(json!("9"))
                            .retry(json!(250)),
                        SseEvent::new("tick", json!("bad")),
                        SseEvent::new("mystery", json!(1)),
                        SseEvent {
                            event: "note".to_string(),
                            id: None,
                            retry: None,
                            data: None,
                        },
                    ],
                    stream_error: Some(json!({ "message": "boom" })),
                    headers: Vec::new(),
                    set_cookies: Vec::new(),
                })
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&request(Method::Get, "/events"));
    assert_eq!(
        response.header("content-type"),
        Some("text/event-stream; charset=utf-8")
    );
    assert_eq!(response.header("cache-control"), Some("no-cache"));
    assert_eq!(
        String::from_utf8(response.body).unwrap(),
        "event: tick\nid: 9\nretry: 250\ndata: 1\n\n\
         event: note\ndata: null\n\nevent: error\ndata: {\"message\":\"boom\"}\n\n"
    );
    assert_eq!(errors.lock().unwrap().len(), 2);
}

#[test]
fn socket_upgrade_and_message_validation() {
    let decl = SocketOutput {
        client_messages: object(vec![("text", string())]),
        server_messages: object(vec![("text", string())]),
    };
    assert!(
        validate_socket_message(&decl, SocketDirection::FromClient, &json!({ "text": "hi" }))
            .is_ok()
    );
    assert!(
        validate_socket_message(&decl, SocketDirection::ToClient, &json!({ "text": 1 })).is_err()
    );

    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/socket")
                .public()
                .query(object(vec![("room", string())]))
                .output_socket(decl)
                .build(|_, _| HandlerResult::socket_accept())
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&request(Method::Get, "/socket"));
    assert_eq!(response.status, 426);
    assert_eq!(body_json(&response), json!({ "error": "upgrade_required" }));

    let mut req = request(Method::Get, "/socket");
    req.query = "room=a".to_string();
    req.headers = vec![
        ("connection".into(), "Upgrade".into()),
        ("upgrade".into(), "websocket".into()),
        ("sec-websocket-key".into(), "abc".into()),
        ("host".into(), "example.com".into()),
        ("origin".into(), "https://evil.example".into()),
    ];
    assert_eq!(router.dispatch(&req).status, 403);

    req.headers.retain(|(name, _)| name != "origin");
    req.headers
        .push(("origin".into(), "https://example.com".into()));
    assert_eq!(router.dispatch(&req).status, 101);

    // Invalid query is refused before accept.
    req.query = String::new();
    assert_eq!(router.dispatch(&req).status, 400);
}
