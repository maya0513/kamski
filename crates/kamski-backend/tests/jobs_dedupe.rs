//! External job dedupe store connection (B-42/B-44): two queues
//! sharing one store stand in for two processes.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::{
    DedupingProducer, Delivery, EnqueueOptions, EnqueueResult, FireResult, JobDecl, JobIdempotency,
    JobProducer, Jobs, MemoryQueue, MemoryQueueBounds, Overlap, PayloadMismatch, Schedule,
};
use kamski_stores::{MemoryJobDedupeStore, Scope};
use kamski_validation::{Value, null, object, string};
use serde_json::json;

fn idempotent_jobs(runs: Arc<AtomicUsize>, fail: Arc<AtomicBool>) -> Jobs {
    Jobs::declare(
        vec![
            JobDecl::new("send", object(vec![("to", string())]), move |_, _| {
                runs.fetch_add(1, Ordering::SeqCst);
                if fail.load(Ordering::SeqCst) {
                    Err("boom".to_string())
                } else {
                    Ok(())
                }
            })
            .idempotency(JobIdempotency {
                queue_scope: false,
                retain_pending_ms: 60_000,
                retain_completed_ms: 60_000,
                on_payload_mismatch: PayloadMismatch::Reject,
            }),
        ],
        Vec::new(),
    )
    .unwrap()
}

fn options(key: &str) -> EnqueueOptions {
    EnqueueOptions {
        delay_ms: 0,
        idempotency_key: Some(key.to_string()),
        correlation_id: None,
    }
}

#[test]
fn idempotent_enqueue_dedupes_across_queues_sharing_a_store() {
    let runs = Arc::new(AtomicUsize::new(0));
    let fail = Arc::new(AtomicBool::new(false));
    let jobs = idempotent_jobs(runs.clone(), fail.clone());
    let store = Arc::new(MemoryJobDedupeStore::new());
    let queue_a =
        MemoryQueue::with_dedupe_store(jobs.clone(), MemoryQueueBounds::default(), store.clone())
            .unwrap();
    let queue_b =
        MemoryQueue::with_dedupe_store(jobs, MemoryQueueBounds::default(), store).unwrap();
    assert_eq!(queue_a.dedupe_scope(), Scope::Process);

    let payload = json!({ "to": "maya@example.com" });
    assert!(matches!(
        queue_a
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Enqueued { .. }
    ));
    // The other process observes the claim, not its own entries.
    assert!(matches!(
        queue_b
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Duplicate { .. }
    ));
    // Same key, different payload: rejected across processes too.
    assert!(
        queue_b
            .enqueue(
                "send",
                json!({ "to": "other@example.com" }),
                options("k1"),
                0
            )
            .is_err()
    );

    queue_a.drain(0);
    assert_eq!(runs.load(Ordering::SeqCst), 1);
    // Completed retention still dedupes.
    assert!(matches!(
        queue_b
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Duplicate { .. }
    ));

    // A dead letter releases the claim at once.
    fail.store(true, Ordering::SeqCst);
    queue_a
        .enqueue("send", payload.clone(), options("k2"), 0)
        .unwrap();
    queue_a.drain(0);
    assert_eq!(queue_a.dead_letters(0).len(), 1);
    fail.store(false, Ordering::SeqCst);
    assert!(matches!(
        queue_b.enqueue("send", payload, options("k2"), 0).unwrap(),
        EnqueueResult::Enqueued { .. }
    ));
    assert_eq!(queue_a.dedupe_settle_errors(), 0);
}

#[test]
fn occurrence_and_overlap_dedupe_across_queues() {
    let runs = Arc::new(Mutex::new(Vec::new()));
    let runs_in = runs.clone();
    let jobs = Jobs::declare(
        vec![JobDecl::new("digest", null(), move |_, context| {
            runs_in
                .lock()
                .unwrap()
                .push(context.scheduled_at.unwrap_or_default());
            Ok(())
        })],
        vec![
            Schedule::new("digest", "0 * * * *", Value::Null)
                .id("hourly")
                .time_zone("UTC")
                .overlap(Overlap::Skip),
        ],
    )
    .unwrap();
    let store = Arc::new(MemoryJobDedupeStore::new());
    let queue_a =
        MemoryQueue::with_dedupe_store(jobs.clone(), MemoryQueueBounds::default(), store.clone())
            .unwrap();
    let queue_b =
        MemoryQueue::with_dedupe_store(jobs, MemoryQueueBounds::default(), store).unwrap();

    assert!(matches!(
        queue_a.fire_schedule("hourly", 3600, 0).unwrap(),
        FireResult::Enqueued { .. }
    ));
    // Same occurrence from the other process: duplicate, even
    // though this queue holds no entry for it.
    assert!(matches!(
        queue_b.fire_schedule("hourly", 3600, 0).unwrap(),
        FireResult::Duplicate { .. }
    ));
    // Next occurrence while the first is pending: overlap skip
    // holds across processes.
    assert!(matches!(
        queue_b.fire_schedule("hourly", 7200, 0).unwrap(),
        FireResult::SkippedOverlap
    ));
    queue_a.drain(0);
    assert_eq!(runs.lock().unwrap().len(), 1);
    // After completion the overlap slot is free, and the skipped
    // occurrence can fire (its claim was released when skipped).
    assert!(matches!(
        queue_b.fire_schedule("hourly", 7200, 0).unwrap(),
        FireResult::Enqueued { .. }
    ));
    queue_b.drain(0);
    // The completed occurrence stays a duplicate.
    assert!(matches!(
        queue_b.fire_schedule("hourly", 3600, 0).unwrap(),
        FireResult::Duplicate { .. }
    ));
}

#[test]
fn direct_occurrence_dedupes_and_failure_releases() {
    let fail = Arc::new(AtomicBool::new(true));
    let fail_in = fail.clone();
    let jobs = Jobs::declare(
        vec![JobDecl::new("tick", null(), move |_, _| {
            if fail_in.load(Ordering::SeqCst) {
                Err("boom".to_string())
            } else {
                Ok(())
            }
        })],
        vec![
            Schedule::new("tick", "30 * * * *", Value::Null)
                .id("direct")
                .time_zone("UTC")
                .delivery(Delivery::Direct),
        ],
    )
    .unwrap();
    let store = Arc::new(MemoryJobDedupeStore::new());
    let queue_a =
        MemoryQueue::with_dedupe_store(jobs.clone(), MemoryQueueBounds::default(), store.clone())
            .unwrap();
    let queue_b =
        MemoryQueue::with_dedupe_store(jobs, MemoryQueueBounds::default(), store).unwrap();

    assert!(matches!(
        queue_a.fire_schedule("direct", 1800, 0).unwrap(),
        FireResult::Failed
    ));
    // Failure released the claim: the other process can fire it.
    fail.store(false, Ordering::SeqCst);
    assert!(matches!(
        queue_b.fire_schedule("direct", 1800, 0).unwrap(),
        FireResult::Ran
    ));
    assert!(matches!(
        queue_a.fire_schedule("direct", 1800, 0).unwrap(),
        FireResult::Duplicate { .. }
    ));
}

#[test]
fn external_store_requires_a_positive_pending_lease() {
    let jobs = Jobs::declare(
        vec![
            JobDecl::new("send", null(), |_, _| Ok(())).idempotency(JobIdempotency {
                queue_scope: false,
                retain_pending_ms: 0,
                retain_completed_ms: 0,
                on_payload_mismatch: PayloadMismatch::Duplicate,
            }),
        ],
        Vec::new(),
    )
    .unwrap();
    let error = MemoryQueue::with_dedupe_store(
        jobs.clone(),
        MemoryQueueBounds::default(),
        Arc::new(MemoryJobDedupeStore::new()),
    )
    .err()
    .unwrap();
    assert!(error.0.contains("retainPendingMs 0"), "{error}");
    // Process-local dedupe still accepts it.
    assert!(MemoryQueue::new(jobs, MemoryQueueBounds::default()).is_ok());
}

#[test]
fn deduping_producer_claims_before_delegating() {
    let runs = Arc::new(AtomicUsize::new(0));
    let fail = Arc::new(AtomicBool::new(false));
    let jobs = idempotent_jobs(runs.clone(), fail);
    let store = Arc::new(MemoryJobDedupeStore::new());
    let inner_a = Arc::new(MemoryQueue::new(jobs.clone(), MemoryQueueBounds::default()).unwrap());
    let inner_b = Arc::new(MemoryQueue::new(jobs.clone(), MemoryQueueBounds::default()).unwrap());
    let producer_a = DedupingProducer::new(jobs.clone(), inner_a.clone(), store.clone()).unwrap();
    let producer_b = DedupingProducer::new(jobs, inner_b.clone(), store).unwrap();

    let payload = json!({ "to": "maya@example.com" });
    assert!(matches!(
        producer_a
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Enqueued { .. }
    ));
    assert!(matches!(
        producer_b
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Duplicate { .. }
    ));
    assert_eq!(inner_b.pending_count(), 0, "duplicate never delegates");

    inner_a.drain(0);
    assert_eq!(runs.load(Ordering::SeqCst), 1);
    assert!(producer_a.complete("send", "k1").unwrap());
    // Completed retention still dedupes; release frees it.
    assert!(matches!(
        producer_b
            .enqueue("send", payload.clone(), options("k1"), 0)
            .unwrap(),
        EnqueueResult::Duplicate { .. }
    ));
    assert!(
        !producer_a.release("send", "k1").unwrap(),
        "already settled"
    );
}
