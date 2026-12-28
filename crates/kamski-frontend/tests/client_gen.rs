//! Client generation from backend declarations (spec B-53): the
//! endpoints below are real backend declarations, read back with
//! `Endpoint::declaration` / `Router::declarations`; only the
//! client function name is supplied by the caller.

use std::sync::Arc;

use kamski_backend::{
    Cors, CsvColumn, CsvOutput, Endpoint, EndpointDeclaration, EndpointIdempotency, HandlerResult,
    ResponseHeader, Router, SseOutput, StoreScopeDeclaration, Webhook,
};
use kamski_core::{Capability, Prior, Request, Requirement, Response, Value};
use kamski_frontend::{
    ClientEndpoint, ClientGenOptions, generate_client, generate_client_from_router,
};
use kamski_stores::{MemoryIdempotencyStore, Scope};
use kamski_validation::{
    FileOptions, array, boolean, coerce_number, email, file, literal, number, object, optional,
    string, undescribed, union,
};
use serde_json::json;

struct SessionCsrf;

impl Requirement for SessionCsrf {
    fn name(&self) -> &str {
        "session"
    }
    fn provides(&self) -> &[Capability] {
        const { &[Capability::new("session", 1), Capability::new("csrf", 1)] }
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({ "id": "s1" }))
    }
}

fn get_article() -> Endpoint {
    Endpoint::builder()
        .method("GET")
        .path("/articles/[slug]")
        .public()
        .params(object(vec![("slug", string())]))
        .query(object(vec![("page", optional(coerce_number()))]))
        .output(object(vec![
            ("title", string()),
            ("tags", array(string())),
            ("rating", optional(number())),
        ]))
        .response_headers(vec![
            ResponseHeader::required("etag", string()),
            ResponseHeader::new("x-total", string()),
        ])
        .error(404, object(vec![("error", literal(json!("not_found")))]))
        .build(|_, _| HandlerResult::value(json!({ "title": "t", "tags": [] })))
        .unwrap()
}

fn generate(name: &str, endpoint: &Endpoint) -> Result<String, String> {
    let declaration = endpoint.declaration();
    generate_client(
        &[ClientEndpoint::new(name, &declaration)],
        &ClientGenOptions::default(),
    )
    .map_err(|error| error.0)
}

#[test]
fn generates_typed_function_with_body_and_headers() {
    let source = generate("getArticle", &get_article()).unwrap();
    assert!(
        source.contains("export async function getArticle("),
        "{source}"
    );
    assert!(source.contains("params: { slug: string }"), "{source}");
    assert!(source.contains("query?: { page?: number }"), "{source}");
    assert!(
        source.contains("body: { title: string; tags: string[]; rating?: number }"),
        "{source}"
    );
    assert!(
        source.contains("headers: { etag: string; \"x-total\": string | undefined }"),
        "{source}"
    );
    assert!(
        source.contains(
            "export type GetArticleError = DeclaredApiError<404, { error: \"not_found\" }, \
             Record<string, never>>;"
        ),
        "{source}"
    );
    assert!(
        source.contains("throw new DeclaredApiError(404,"),
        "{source}"
    );
    assert!(
        source.contains("buildPath(\"/articles/[slug]\""),
        "{source}"
    );
    assert!(
        source.contains("appendQuery(query, \"page\", input.query?.page)"),
        "{source}"
    );
    assert!(source.contains("credentials: \"same-origin\""), "{source}");
}

#[test]
fn csrf_and_idempotency_headers_are_sent() {
    let endpoint = Endpoint::builder()
        .method("POST")
        .path("/orders")
        .requires(vec![Box::new(SessionCsrf)])
        .requirement_headers(vec!["x-csrf-token"])
        .store_scopes(vec![StoreScopeDeclaration::requirement(
            "session",
            "session",
            Scope::Shared,
        )])
        .body(object(vec![
            ("email", email()),
            (
                "items",
                array(object(vec![("sku", string()), ("qty", number())])),
            ),
        ]))
        .output(object(vec![("id", string())]))
        .status(201)
        .idempotency(EndpointIdempotency::new(
            |_, _| Some("u1".to_string()),
            Arc::new(MemoryIdempotencyStore::new()),
        ))
        .build(|_, _| HandlerResult::value(json!({ "id": "o1" })))
        .unwrap();
    let source = generate("createOrder", &endpoint).unwrap();
    assert!(source.contains("idempotencyKey?: string"), "{source}");
    assert!(
        source.contains(
            "headers.set(\"idempotency-key\", input.idempotencyKey ?? \
             options.idempotencyKey?.() ?? crypto.randomUUID())"
        ),
        "{source}"
    );
    assert!(source.contains("cookieValue(\"kamski_csrf\")"), "{source}");
    assert!(
        source.contains("headers.set(\"x-csrf-token\", csrf)"),
        "{source}"
    );
    assert!(source.contains("response.status === 201"), "{source}");
    assert!(source.contains("email: string"), "{source}");

    // A CSRF header the declaration does not name is refused, not
    // silently sent where the server never looks.
    let declaration = endpoint.declaration();
    let options = ClientGenOptions {
        csrf_header: "x-other-token".to_string(),
        ..ClientGenOptions::default()
    };
    let error = generate_client(
        &[ClientEndpoint::new("createOrder", &declaration)],
        &options,
    )
    .unwrap_err();
    assert!(error.0.contains("csrf_header"), "{}", error.0);
}

#[test]
fn multipart_and_no_content_and_rest_params() {
    let endpoint = Endpoint::builder()
        .method("POST")
        .path("/files/[...path]")
        .public()
        .params(object(vec![("path", array(string()))]))
        .body_multipart(object(vec![
            ("file", file(FileOptions::default()).unwrap()),
            ("note", optional(string())),
        ]))
        .output_no_content()
        .status(204)
        .build(|_, _| HandlerResult::no_content())
        .unwrap();
    let source = generate("uploadFile", &endpoint).unwrap();
    assert!(source.contains("params: { path: string[] }"), "{source}");
    assert!(
        source.contains("body: { file: File; note?: string }"),
        "{source}"
    );
    assert!(
        source.contains("appendForm(form, \"file\", input.body.file)"),
        "{source}"
    );
    assert!(source.contains("body: undefined"), "{source}");
}

#[test]
fn form_body_csv_and_raw_outputs() {
    let form = Endpoint::builder()
        .method("POST")
        .path("/search")
        .public()
        .body_form(object(vec![("q", string())]))
        .output_csv(CsvOutput {
            columns: vec![CsvColumn::field("title")],
            filename: "results.csv".to_string(),
        })
        .build(|_, _| HandlerResult::csv(vec![]))
        .unwrap();
    let source = generate("searchCsv", &form).unwrap();
    assert!(
        source.contains("application/x-www-form-urlencoded"),
        "{source}"
    );
    assert!(source.contains("body: string"), "{source}");
    assert!(source.contains("await response.text()"), "{source}");
}

#[test]
fn union_literal_raw_and_cors_credentials() {
    let endpoint = Endpoint::builder()
        .method("GET")
        .path("/dl")
        .public()
        .query(object(vec![(
            "format",
            union(vec![literal(json!("pdf")), literal(json!("csv"))]),
        )]))
        .cors(Cors::new(vec!["https://partner.example"]).credentials(true))
        .output_raw(vec!["application/pdf"])
        .build(|_, _| HandlerResult::raw("application/pdf", vec![]))
        .unwrap();
    let source = generate("download", &endpoint).unwrap();
    assert!(source.contains("format: \"pdf\" | \"csv\""), "{source}");
    assert!(source.contains("body: Blob"), "{source}");
    assert!(source.contains("await response.blob()"), "{source}");
    // The declared CORS credentials mode is the fetch mode.
    assert!(source.contains("credentials: \"include\""), "{source}");

    let mut declaration = endpoint.declaration();
    declaration.cors = Some(Cors::new(vec!["https://partner.example"]));
    let source = generate_client(
        &[ClientEndpoint::new("download", &declaration)],
        &ClientGenOptions::default(),
    )
    .unwrap();
    assert!(source.contains("credentials: \"omit\""), "{source}");
}

#[test]
fn endpoint_without_input_takes_options_only() {
    let endpoint = Endpoint::builder()
        .method("GET")
        .path("/health")
        .public()
        .output(object(vec![("ok", boolean())]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap();
    let source = generate("health", &endpoint).unwrap();
    assert!(
        source.contains("export async function health(options: ClientOptions = {})"),
        "{source}"
    );
}

#[test]
fn generation_is_deterministic_and_router_complete() {
    let mut router = Router::new();
    router.register(get_article()).unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/ping")
                .public()
                .output_no_content()
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();
    let options = ClientGenOptions::default();
    // Declarations come back in dispatch order; names align to it.
    let declarations = router.declarations();
    assert_eq!(declarations.len(), 2);
    let names: Vec<&str> = declarations
        .iter()
        .map(|d| {
            if d.path == "/ping" {
                "ping"
            } else {
                "getArticle"
            }
        })
        .collect();
    let first = generate_client_from_router(&router, &names, &options).unwrap();
    let second = generate_client_from_router(&router, &names, &options).unwrap();
    assert_eq!(first, second);
    assert!(first.contains("export async function ping("), "{first}");
    assert!(
        first.contains("export async function getArticle("),
        "{first}"
    );
    // A name count that leaves an endpoint out is an error.
    let error = generate_client_from_router(&router, &["ping"], &options).unwrap_err();
    assert!(error.0.contains("names 1 endpoints"), "{}", error.0);
    // Duplicate client names are an error.
    let error = generate_client_from_router(&router, &["same", "same"], &options).unwrap_err();
    assert!(error.0.contains("rename"), "{}", error.0);
}

#[test]
fn streaming_and_webhook_endpoints_are_refused_by_kind() {
    let sse = Endpoint::builder()
        .method("GET")
        .path("/events")
        .public()
        .output_sse(SseOutput {
            events: vec![("tick".to_string(), number())],
            error_schema: None,
        })
        .build(|_, _| HandlerResult::sse(vec![]))
        .unwrap();
    let error = generate("events", &sse).unwrap_err();
    assert!(error.contains("sse output is streaming"), "{error}");

    let webhook = Endpoint::builder()
        .method("POST")
        .path("/hooks/payment")
        .public()
        .body(object(vec![("amount", number())]))
        .output(object(vec![("ok", boolean())]))
        .webhook(Webhook::new("application/json", "x-signature", |_| true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap();
    let error = generate("paymentHook", &webhook).unwrap_err();
    assert!(error.contains("webhook"), "{error}");
    assert!(error.contains("signing secret"), "{error}");
}

#[test]
fn invalid_declaration_is_a_declaration_error() {
    // A hand-assembled declaration is plain data; generation
    // refuses shapes it cannot carry instead of emitting a
    // broken client.
    let options = ClientGenOptions::default();
    let base: EndpointDeclaration = get_article().declaration();
    let check = |declaration: &EndpointDeclaration| {
        generate_client(&[ClientEndpoint::new("getArticle", declaration)], &options)
    };
    // Params mismatch.
    let mut declaration = base.clone();
    declaration.params = Some(object(vec![("id", string())]));
    assert!(check(&declaration).is_err());
    // Missing params schema.
    let mut declaration = base.clone();
    declaration.params = None;
    assert!(check(&declaration).is_err());
    // Undescribed schema.
    let mut declaration = base.clone();
    declaration.query = Some(object(vec![("q", undescribed(string()))]));
    let error = check(&declaration).unwrap_err();
    assert!(error.0.contains("no description"), "{}", error.0);
    // Declared error duplicating the success status.
    let mut declaration = base.clone();
    declaration.errors[0].status = 200;
    assert!(check(&declaration).is_err());
    // Bad client name.
    let error =
        generate_client(&[ClientEndpoint::new("Get Article", &base)], &options).unwrap_err();
    assert!(error.0.contains("camelCase"), "{}", error.0);
}
