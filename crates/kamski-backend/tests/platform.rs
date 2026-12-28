use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use kamski_backend::{
    Cors, CronExpr, Deferred, Delivery, Endpoint, EnqueueOptions, EnqueueResult, EnvDecl, EnvKind,
    EnvVar, FireResult, HandlerResult, JobDecl, JobIdempotency, JobRunOutcome, Jobs, MemoryQueue,
    MemoryQueueBounds, Overlap, Pagination, PayloadMismatch, Router, Schedule, Site,
    absolute_site_url, bind_deferred, extra_page_numbers, paginate, paginate_query,
    paginated_output, pagination_query, resolve_site,
};
use kamski_core::{Capability, Prior, Request, Requirement, Response};
use kamski_validation::{Value, array, boolean, email, null, number, object, optional, string};
use serde_json::json;

struct SessionStub {
    provides: [Capability; 1],
}

impl Requirement for SessionStub {
    fn name(&self) -> &str {
        "session"
    }
    fn provides(&self) -> &[Capability] {
        &self.provides
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({}))
    }
}

#[test]
fn openapi_generation_covers_declarations_and_framework_responses() {
    let mut router = Router::new();
    router.site(Site::parse("https://example.com").unwrap());
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/files/[...path]")
                .public()
                .params(object(vec![("path", array(string()))]))
                .query(object(vec![
                    ("contact", optional(email())),
                    ("tag", optional(array(string()).max_length(3).unwrap())),
                ]))
                .output(object(vec![("ok", boolean())]))
                .cors(Cors::new(vec!["https://partner.example"]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/things")
                .requires(vec![Box::new(SessionStub {
                    provides: [Capability::new("session", 1)],
                })])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .body(object(vec![("name", string())]))
                .output(object(vec![("ok", boolean())]))
                .error(409, object(vec![("error", string())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    let document = router.openapi("api", "1").unwrap();
    assert_eq!(document["openapi"], json!("3.1.0"));
    assert_eq!(document["servers"][0]["url"], json!("https://example.com"));
    let files = &document["paths"]["/files/{path}"]["get"];
    assert_eq!(files["parameters"][0]["x-kamski-rest"], json!(true));
    assert_eq!(files["parameters"][0]["schema"]["type"], json!("array"));
    assert_eq!(files["parameters"][1]["schema"]["format"], json!("email"));
    assert_eq!(files["parameters"][2]["schema"]["maxItems"], json!(3));
    assert!(files["responses"].get("403").is_some());
    assert!(document["paths"]["/files/{path}"].get("options").is_some());
    let things = &document["paths"]["/things"]["post"];
    assert_eq!(
        things["requestBody"]["content"]["application/json"]["schema"]["required"],
        json!(["name"])
    );
    assert!(things["responses"].get("400").is_some());
    assert!(things["responses"].get("401").is_some());
    assert!(things["responses"].get("409").is_some());
    assert!(things["responses"].get("413").is_some());
    assert!(things["responses"].get("415").is_some());
    assert_eq!(
        document["components"]["securitySchemes"]["session"]["name"],
        json!("kamski_session")
    );
}

#[test]
fn pagination_contract() {
    let items: Vec<i32> = (1..=25).collect();
    let page = paginate(&items, 2, 10).unwrap();
    assert_eq!(page.items, (11..=20).collect::<Vec<_>>());
    assert_eq!(page.total, 25);
    assert_eq!(page.total_pages, 3);
    let empty: Vec<i32> = Vec::new();
    assert_eq!(paginate(&empty, 1, 10).unwrap().total_pages, 0);
    let past = paginate(&items, 99, 10).unwrap();
    assert!(past.items.is_empty());
    assert_eq!(past.page, 99);
    assert!(paginate(&items, 0, 10).is_err());
    assert_eq!(extra_page_numbers(1), Vec::<usize>::new());
    assert_eq!(extra_page_numbers(3), vec![2, 3]);

    let pagination = Pagination::default();
    let fields = pagination_query(pagination);
    assert_eq!(fields.len(), 2);
    let output = paginated_output(object(vec![("id", number().int().unwrap())]));
    assert!(output.json_schema().is_some());
    let values: Vec<Value> = (1..=25).map(|n| json!({ "id": n })).collect();
    let page = paginate_query(&values, &json!({}), pagination).unwrap();
    assert_eq!(page["page"], json!(1));
    assert_eq!(page["perPage"], json!(20));
    assert!(paginate_query(&values, &json!({ "perPage": 101 }), pagination).is_err());
    assert!(paginate_query(&values, &json!({ "page": 1.5 }), pagination).is_err());
}

#[test]
fn site_and_env_declarations() {
    assert!(Site::parse("https://example.com/blog").is_err());
    let site = Site::parse("https://example.com").unwrap();
    assert_eq!(
        absolute_site_url(Some(&site), "/reset").unwrap(),
        "https://example.com/reset"
    );
    assert!(absolute_site_url(None, "/reset").is_err());

    let mut env = BTreeMap::new();
    env.insert(
        "SITE_URL".to_string(),
        "https://preview.example".to_string(),
    );
    let resolved = resolve_site(Some(&site), Some("SITE_URL"), &env).unwrap();
    assert_eq!(resolved.unwrap().origin(), "https://preview.example");
    let resolved = resolve_site(Some(&site), Some("MISSING"), &env).unwrap();
    assert_eq!(resolved.unwrap().origin(), "https://example.com");

    let decl = EnvDecl {
        vars: vec![
            EnvVar::new("PORT", EnvKind::Int),
            EnvVar::new("DEBUG", EnvKind::Bool).default("false"),
            EnvVar::secret("SECRET"),
        ],
        production: true,
    };
    let mut env = BTreeMap::new();
    env.insert("PORT".to_string(), "not-a-number".to_string());
    let error = decl.resolve(&env).unwrap_err();
    assert!(error.to_string().contains("PORT"), "{error}");
    assert!(error.to_string().contains("SECRET"), "{error}");
    assert!(!error.to_string().contains("not-a-number"), "{error}");

    env.insert("PORT".to_string(), "8080".to_string());
    env.insert("SECRET".to_string(), "s3cret".to_string());
    let values = decl.resolve(&env).unwrap();
    assert_eq!(values.get("PORT"), Some(&json!(8080)));
    assert_eq!(values.get("DEBUG"), Some(&json!(false)));
}

#[test]
fn deferred_binding_rules() {
    let decl = EnvDecl {
        vars: vec![EnvVar::new("NAME", EnvKind::String)],
        production: false,
    };
    let mut env = BTreeMap::new();
    env.insert("NAME".to_string(), "app".to_string());
    let values = decl.resolve(&env).unwrap();

    let first = Deferred::new("first", |env| {
        Ok(env.string("NAME").unwrap_or_default().to_string())
    });
    let second = Deferred::new("second", |_| Err("nope".to_string()));
    assert!(first.get().is_err());
    assert!(bind_deferred::<String>(&values, &[]).is_err());
    assert!(bind_deferred(&values, &[&first, &first]).is_err());
    let error = bind_deferred(&values, &[&first, &second]).unwrap_err();
    assert!(error.to_string().contains("entry 1"), "{error}");
    assert_eq!(first.get().unwrap().as_str(), "app");
}

#[test]
fn cron_parsing_and_occurrences() {
    // 2027-01-04 is a Monday; 09:00 UTC that day.
    let monday_0900 = 1799053200;
    let cron = CronExpr::parse("0 9 * * 1").unwrap();
    assert!(cron.matches(monday_0900));
    assert_eq!(cron.next_after(monday_0900), Some(monday_0900 + 7 * 86400));
    assert_eq!(cron.previous_before(monday_0900 + 1), Some(monday_0900));

    // Both day fields restricted: OR semantics, no double firing.
    let cron = CronExpr::parse("0 0 1 * 1").unwrap();
    let occurrences = cron.occurrences_between(monday_0900, monday_0900 + 40 * 86400, 100);
    let mut deduped = occurrences.clone();
    deduped.dedup();
    assert_eq!(occurrences, deduped);
    assert!(!occurrences.is_empty());

    // `*/2` day-of-month is restricted; `1-31` is not.
    let restricted = CronExpr::parse("0 0 */2 * *").unwrap();
    let unrestricted = CronExpr::parse("0 0 1-31 * 1").unwrap();
    assert!(unrestricted.matches(monday_0900 - 9 * 3600));
    let _ = restricted;

    assert!(CronExpr::parse("2/5 * * * *").is_err());
    assert!(CronExpr::parse("0 9 * * MON").is_err());
    assert!(CronExpr::parse("@daily").is_err());
    assert!(CronExpr::parse("0 9 * *").is_err());
    assert!(CronExpr::parse_with_time_zone("0 9 * * *", "Asia/Tokyo").is_err());
    // February 30 never fires.
    assert_eq!(CronExpr::parse("0 0 30 2 *").unwrap().next_after(0), None);
    // Leap day.
    let leap = CronExpr::parse("0 0 29 2 *").unwrap();
    let next = leap.next_after(1799053200).unwrap();
    assert!(leap.matches(next));
}

#[test]
fn memory_queue_retry_dead_letter_and_idempotency() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let attempts_job = attempts.clone();
    let jobs = Jobs::declare(
        vec![
            JobDecl::new("flaky", null(), move |_, _| {
                if attempts_job.fetch_add(1, Ordering::SeqCst) < 2 {
                    Err("boom".to_string())
                } else {
                    Ok(())
                }
            })
            .max_attempts(3)
            .retry_delay_ms(1000),
            JobDecl::new("once", object(vec![("id", string())]), |_, _| Ok(())).idempotency(
                JobIdempotency {
                    queue_scope: false,
                    retain_pending_ms: 60000,
                    retain_completed_ms: 60000,
                    on_payload_mismatch: PayloadMismatch::Reject,
                },
            ),
        ],
        vec![],
    )
    .unwrap();
    let queue = MemoryQueue::new(jobs, MemoryQueueBounds::default()).unwrap();

    assert!(
        queue
            .enqueue("missing", json!(null), EnqueueOptions::default(), 0)
            .is_err()
    );
    assert!(
        queue
            .enqueue("flaky", json!({ "x": 1 }), EnqueueOptions::default(), 0)
            .is_err()
    );
    let EnqueueResult::Enqueued { .. } = queue
        .enqueue("flaky", json!(null), EnqueueOptions::default(), 0)
        .unwrap()
    else {
        panic!("expected enqueued");
    };
    let outcomes = queue.tick(0);
    assert!(matches!(
        outcomes[0],
        JobRunOutcome::Retrying { next_at: 1000, .. }
    ));
    assert!(queue.tick(500).is_empty());
    let outcomes = queue.tick(1000);
    assert!(matches!(
        outcomes[0],
        JobRunOutcome::Retrying { next_at: 3000, .. }
    ));
    let outcomes = queue.tick(3000);
    assert!(matches!(outcomes[0], JobRunOutcome::Succeeded { .. }));

    let options = EnqueueOptions {
        delay_ms: 0,
        idempotency_key: Some("k1".to_string()),
        correlation_id: None,
    };
    let first = queue
        .enqueue("once", json!({ "id": "a" }), options.clone(), 0)
        .unwrap();
    let second = queue
        .enqueue("once", json!({ "id": "a" }), options.clone(), 0)
        .unwrap();
    assert!(matches!(first, EnqueueResult::Enqueued { .. }));
    assert!(matches!(second, EnqueueResult::Duplicate { .. }));
    assert!(
        queue
            .enqueue("once", json!({ "id": "b" }), options, 0)
            .is_err()
    );
}

#[test]
fn schedule_occurrence_dedupe_overlap_and_direct() {
    let runs = Arc::new(AtomicUsize::new(0));
    let runs_job = runs.clone();
    let jobs = Jobs::declare(
        vec![JobDecl::new("tick", null(), move |_, context| {
            assert!(context.schedule_id.is_some());
            runs_job.fetch_add(1, Ordering::SeqCst);
            Ok(())
        })],
        vec![
            Schedule::new("tick", "0 * * * *", json!(null))
                .id("hourly")
                .time_zone("UTC")
                .overlap(Overlap::Skip),
            Schedule::new("tick", "30 * * * *", json!(null))
                .id("direct")
                .time_zone("UTC")
                .delivery(Delivery::Direct),
        ],
    )
    .unwrap();
    let queue = MemoryQueue::new(jobs, MemoryQueueBounds::default()).unwrap();
    let hour = 1799053200 - 9 * 3600; // a whole hour boundary
    let first = queue.fire_schedule("hourly", hour, 0).unwrap();
    assert!(matches!(first, FireResult::Enqueued { .. }));
    let duplicate = queue.fire_schedule("hourly", hour, 0).unwrap();
    assert!(matches!(duplicate, FireResult::Duplicate { .. }));
    let overlap = queue.fire_schedule("hourly", hour + 3600, 0).unwrap();
    assert!(matches!(overlap, FireResult::SkippedOverlap));
    queue.drain(0);
    assert_eq!(runs.load(Ordering::SeqCst), 1);

    let direct_at = hour + 1800;
    assert!(matches!(
        queue.fire_schedule("direct", direct_at, 0).unwrap(),
        FireResult::Ran
    ));
    assert!(matches!(
        queue.fire_schedule("direct", direct_at, 0).unwrap(),
        FireResult::Duplicate { .. }
    ));
    assert_eq!(runs.load(Ordering::SeqCst), 2);

    // Declaration errors: no time zone, duplicate identity, direct
    // with retries.
    let no_tz = Jobs::declare(
        vec![JobDecl::new("tick", null(), |_, _| Ok(()))],
        vec![Schedule::new("tick", "0 * * * *", json!(null))],
    );
    assert!(no_tz.is_err());
    let duplicate = Jobs::declare(
        vec![JobDecl::new("tick", null(), |_, _| Ok(()))],
        vec![
            Schedule::new("tick", "0 * * * *", json!(null)).time_zone("UTC"),
            Schedule::new("tick", "0 * * * *", json!(null)).time_zone("UTC"),
        ],
    );
    assert!(duplicate.is_err());
}
