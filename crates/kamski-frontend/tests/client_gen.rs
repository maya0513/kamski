use kamski_frontend::{
    BodyMeta, ClientAuth, ClientGenOptions, DeclaredErrorMeta, EndpointMeta, Method, OutputMeta,
    ResponseHeaderMeta, generate_client,
};
use kamski_validation::{
    FileOptions, array, boolean, coerce_number, email, file, literal, number, object, optional,
    string, undescribed, union,
};
use serde_json::json;

fn get_article() -> EndpointMeta {
    let mut meta = EndpointMeta::new(
        "getArticle",
        Method::Get,
        "/articles/[slug]",
        OutputMeta::Json(object(vec![
            ("title", string()),
            ("tags", array(string())),
            ("rating", optional(number())),
        ])),
    );
    meta.params = Some(object(vec![("slug", string())]));
    meta.query = Some(object(vec![("page", optional(coerce_number()))]));
    meta.response_headers = vec![
        ResponseHeaderMeta::required("etag"),
        ResponseHeaderMeta::new("x-total"),
    ];
    meta.errors = vec![DeclaredErrorMeta {
        status: 404,
        schema: object(vec![("error", literal(json!("not_found")))]),
        headers: vec![],
    }];
    meta
}

#[test]
fn generates_typed_function_with_body_and_headers() {
    let source = generate_client(&[get_article()], &ClientGenOptions::default()).unwrap();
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
    let mut meta = EndpointMeta::new(
        "createOrder",
        Method::Post,
        "/orders",
        OutputMeta::Json(object(vec![("id", string())])),
    );
    meta.body = Some(BodyMeta::Json(object(vec![
        ("email", email()),
        (
            "items",
            array(object(vec![("sku", string()), ("qty", number())])),
        ),
    ])));
    meta.auth = ClientAuth::SessionCsrf;
    meta.idempotency = true;
    meta.status = 201;
    let source = generate_client(&[meta], &ClientGenOptions::default()).unwrap();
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
}

#[test]
fn multipart_and_no_content_and_rest_params() {
    let mut upload = EndpointMeta::new(
        "uploadFile",
        Method::Post,
        "/files/[...path]",
        OutputMeta::NoContent,
    );
    upload.params = Some(object(vec![("path", array(string()))]));
    upload.body = Some(BodyMeta::Multipart(object(vec![
        ("file", file(FileOptions::default()).unwrap()),
        ("note", optional(string())),
    ])));
    upload.status = 204;
    let source = generate_client(&[upload], &ClientGenOptions::default()).unwrap();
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
fn union_literal_and_raw_types() {
    let mut meta = EndpointMeta::new("download", Method::Get, "/dl", OutputMeta::Raw);
    meta.query = Some(object(vec![(
        "format",
        union(vec![literal(json!("pdf")), literal(json!("csv"))]),
    )]));
    let source = generate_client(&[meta], &ClientGenOptions::default()).unwrap();
    assert!(source.contains("format: \"pdf\" | \"csv\""), "{source}");
    assert!(source.contains("body: Blob"), "{source}");
    assert!(source.contains("await response.blob()"), "{source}");
}

#[test]
fn endpoint_without_input_takes_options_only() {
    let meta = EndpointMeta::new(
        "health",
        Method::Get,
        "/health",
        OutputMeta::Json(object(vec![("ok", boolean())])),
    );
    let source = generate_client(&[meta], &ClientGenOptions::default()).unwrap();
    assert!(
        source.contains("export async function health(options: ClientOptions = {})"),
        "{source}"
    );
}

#[test]
fn generation_is_deterministic() {
    let endpoints = vec![get_article()];
    let first = generate_client(&endpoints, &ClientGenOptions::default()).unwrap();
    let second = generate_client(&endpoints, &ClientGenOptions::default()).unwrap();
    assert_eq!(first, second);
}

#[test]
fn invalid_metadata_is_a_declaration_error() {
    let options = ClientGenOptions::default();
    // Duplicate names.
    assert!(generate_client(&[get_article(), get_article()], &options).is_err());
    // Params mismatch.
    let mut meta = get_article();
    meta.params = Some(object(vec![("id", string())]));
    assert!(generate_client(&[meta], &options).is_err());
    // Missing params schema.
    let mut meta = get_article();
    meta.params = None;
    assert!(generate_client(&[meta], &options).is_err());
    // Undescribed schema.
    let mut meta = get_article();
    meta.query = Some(object(vec![("q", undescribed(string()))]));
    let error = generate_client(&[meta], &options).unwrap_err();
    assert!(error.0.contains("no description"), "{error:?}");
    // Idempotency / CSRF on a safe method.
    let mut meta = get_article();
    meta.idempotency = true;
    assert!(generate_client(&[meta], &options).is_err());
    let mut meta = get_article();
    meta.auth = ClientAuth::SessionCsrf;
    assert!(generate_client(&[meta], &options).is_err());
    // Body on GET.
    let mut meta = get_article();
    meta.body = Some(BodyMeta::Json(object(vec![])));
    assert!(generate_client(&[meta], &options).is_err());
    // Declared error duplicating success / out of range.
    let mut meta = get_article();
    meta.errors = vec![DeclaredErrorMeta::new(200, object(vec![]))];
    assert!(generate_client(&[meta], &options).is_err());
    // Bad client name.
    let mut meta = get_article();
    meta.name = "Get Article".to_string();
    assert!(generate_client(&[meta], &options).is_err());
}
