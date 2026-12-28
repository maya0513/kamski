/// Job declarations and the producer contract (B-39..B-42). The
/// payload schema is the wire payload itself: no conversion schemas,
/// JSON shape only, size-capped. The transport is named in the
/// declaration; producer hooks are declared explicitly, function or
/// null, because a missing hook is a choice, not an omission.

///|
pub(all) struct JobContext {
  id : String
  name : String
  payload : @json.Json
  attempts : Int32
  idempotency_key : String?
  schedule_id : String?
  scheduled_at_ms : Int64?
  now_ms : Int64
}

///|
#derive(Eq, Debug)
pub(all) enum DedupeScope {
  JobScope
  QueueScope
}

///|
#derive(Eq, Debug)
pub(all) enum MismatchPolicy {
  RejectMismatch
  DuplicateMismatch
}

///|
pub(all) struct JobIdempotencyDecl {
  scope : DedupeScope
  pending_ms : Int64
  completed_ms : Int64
  on_mismatch : MismatchPolicy
}

///|
pub fn job_idempotency(
  scope~ : DedupeScope = JobScope,
  pending_ms~ : Int64,
  completed_ms~ : Int64,
  on_mismatch~ : MismatchPolicy = RejectMismatch,
) -> Result[JobIdempotencyDecl, @validation.DeclarationError] {
  if pending_ms <= 0L || completed_ms < 0L {
    return Err(
      decl_error(
        "invalid_job_idempotency",
        "job idempotency",
        "pending \{pending_ms} ms and completed \{completed_ms} ms retention do not form a valid range",
        "declare a positive pending retention and a non-negative completed retention",
      ),
    )
  }
  Ok({ scope, pending_ms, completed_ms, on_mismatch, })
}

///|
pub struct JobDecl {
  name : String
  payload_schema : @validation.Schema
  handler : async (JobContext) -> Unit
  max_attempts : Int32
  retry_delay_ms : Int64
  idempotency : JobIdempotencyDecl?
}

///|
pub fn job_decl(
  name~ : String,
  payload_schema~ : @validation.Schema,
  handler~ : async (JobContext) -> Unit,
  max_attempts~ : Int32 = 3,
  retry_delay_ms~ : Int64 = 1000L,
  idempotency~ : JobIdempotencyDecl? = None,
) -> Result[JobDecl, @validation.DeclarationError] {
  run_decl(() => {
    if name.is_empty() || has_control(name) {
      fail_decl(
        "invalid_job", "job declaration", "job name is empty or contains control characters",
        "declare a plain job name",
      )
    }
    // The payload schema is the wire shape: no coerce, no file
    // (B-05, B-39). A payload-less job declares the null schema.
    check_placement(payload_schema, "job \{name} payload", false, false)
    if max_attempts < 1 {
      fail_decl(
        "invalid_job",
        "job \{name}",
        "maxAttempts \{max_attempts} is not positive",
        "declare at least one attempt",
      )
    }
    if retry_delay_ms < 0L {
      fail_decl(
        "invalid_job",
        "job \{name}",
        "retryDelayMs \{retry_delay_ms} is negative",
        "declare a non-negative retry delay",
      )
    }
    {
      name,
      payload_schema,
      handler,
      max_attempts,
      retry_delay_ms,
      idempotency,
    }
  })
}

///|
pub fn JobDecl::name(self : JobDecl) -> String {
  self.name
}

///|
/// The payload byte cap (B-39).
pub fn job_payload_max_bytes() -> Int64 {
  131072L
}

///|
/// Validates a payload for enqueue: JSON shape, finite numbers,
/// the byte cap, then the declared schema. The returned value is a
/// snapshot the caller cannot mutate afterwards (X-03, X-05).
pub fn validate_job_payload(
  job : JobDecl,
  payload : @json.Json,
) -> Result[@json.Json, @validation.DeclarationError] {
  if !json_shape_ok(payload, 0) {
    return Err(
      decl_error(
        "invalid_job_payload",
        "job \{job.name}",
        "the payload is not plain JSON data (null, boolean, finite number, string, array, plain object)",
        "enqueue plain JSON data only; class instances, dates, maps, files, and undefined fields do not cross",
      ),
    )
  }
  let encoded = canonical_json(payload)
  if @utf8.encode(encoded).length().to_int64() > job_payload_max_bytes() {
    return Err(
      decl_error(
        "invalid_job_payload",
        "job \{job.name}",
        "the payload exceeds \{job_payload_max_bytes()} bytes",
        "shrink the payload or store the bulk elsewhere and enqueue a reference",
      ),
    )
  }
  match job.payload_schema.validate(@validation.clone_json(payload)) {
    Ok(validated) => Ok(validated)
    Err(issues) =>
      Err(
        decl_error(
          "invalid_job_payload",
          "job \{job.name}",
          "the payload does not match the declared schema: " +
          issues.map(fn(issue) { issue.code }).join(", "),
          "enqueue a payload matching the declared schema",
        ),
      )
  }
}

///|
fn json_shape_ok(value : @json.Json, depth : Int32) -> Bool {
  if depth > 100 {
    return false
  }
  match value {
    @json.Json::Number(n, ..) => n == n && n != 1.0 / 0.0 && n != -1.0 / 0.0
    @json.Json::Array(items) =>
      items.all(fn(item) { json_shape_ok(item, depth + 1) })
    @json.Json::Object(fields) => {
      for _, field in fields {
        if !json_shape_ok(field, depth + 1) {
          return false
        }
      }
      true
    }
    _ => true
  }
}

///|
pub(all) enum QueueTransport {
  MemoryQueue
  CloudflareQueue
  CustomQueue(String)
}

///|
pub fn QueueTransport::to_string(self : QueueTransport) -> String {
  match self {
    MemoryQueue => "memory"
    CloudflareQueue => "cloudflare"
    CustomQueue(name) => name
  }
}

///|
pub(all) struct JobEnvelope {
  id : String
  name : String
  payload : @json.Json
  idempotency_key : String?
  schedule_id : String?
  scheduled_at_ms : Int64?
  delay_ms : Int64
}

///|
/// Producer runtime hooks. Each is a function or an explicit null;
/// null means send-only for that hook and is a declared choice
/// (B-40). The jobs harness throws when a null hook is exercised
/// instead of silently substituting another queue (B-45).
pub(all) struct ProducerHooks {
  dead_letters : (async () -> Array[@json.Json])?
  drain : (async (Int64) -> Unit)?
  enqueue_occurrence : (async (JobEnvelope) -> Unit)?
  pending_count : (async () -> Int32)?
}

///|
pub fn producer_hooks(
  dead_letters~ : (async () -> Array[@json.Json])?,
  drain~ : (async (Int64) -> Unit)?,
  enqueue_occurrence~ : (async (JobEnvelope) -> Unit)?,
  pending_count~ : (async () -> Int32)?,
) -> ProducerHooks {
  { dead_letters, drain, enqueue_occurrence, pending_count, }
}

///|
pub struct ProducerDecl {
  transport : QueueTransport
  hooks : ProducerHooks
  send : (async (JobEnvelope) -> Result[Unit, String])?
  dead_letter_retain_ms : Int64
}

///|
/// Declares a queue producer. Memory is exact-millisecond delay;
/// Cloudflare rounds delay up to whole seconds (B-40). A custom
/// transport must supply its send function; memory must not, since
/// the tick model owns execution there.
pub fn producer_decl(
  transport~ : QueueTransport,
  hooks~ : ProducerHooks,
  send~ : (async (JobEnvelope) -> Result[Unit, String])? = None,
  dead_letter_retain_ms~ : Int64 = 345600000L,
) -> Result[ProducerDecl, @validation.DeclarationError] {
  match transport {
    MemoryQueue => {
      if send is Some(_) {
        return Err(
          decl_error(
            "invalid_producer", "queue producer", "a send function is declared for the memory transport, which the tick model owns",
            "drop send for memory, or name the custom transport",
          ),
        )
      }
      if dead_letter_retain_ms < 60000L || dead_letter_retain_ms > 1209600000L {
        return Err(
          decl_error(
            "invalid_producer",
            "queue producer",
            "deadLetterRetainMs \{dead_letter_retain_ms} is outside 60000 to 1209600000",
            "declare how long memory dead letters are retained, within two weeks",
          ),
        )
      }
    }
    CloudflareQueue | CustomQueue(_) =>
      if send is None {
        return Err(
          decl_error(
            "invalid_producer",
            "queue producer",
            "the \{transport.to_string()} transport declares no send function",
            "supply the producer send function for this transport",
          ),
        )
      }
  }
  Ok({ transport, hooks, send, dead_letter_retain_ms, })
}

///|
/// The delay the transport will actually apply (B-40). Over-cap
/// delays are refused, not clamped into a different schedule.
pub fn ProducerDecl::effective_delay_ms(
  self : ProducerDecl,
  requested_ms : Int64,
) -> Result[Int64, @validation.DeclarationError] {
  if requested_ms < 0L {
    return Err(
      decl_error(
        "invalid_delay",
        "queue producer",
        "delay \{requested_ms} ms is negative",
        "declare a non-negative delay",
      ),
    )
  }
  match self.transport {
    MemoryQueue =>
      if requested_ms > 2147483647L {
        Err(
          decl_error(
            "invalid_delay",
            "queue producer",
            "delay \{requested_ms} ms exceeds the memory cap of 2147483647 ms",
            "declare a delay within the memory transport cap",
          ),
        )
      } else {
        Ok(requested_ms)
      }
    CloudflareQueue => {
      let seconds = (requested_ms + 999L) / 1000L
      if seconds * 1000L > 43200000L {
        Err(
          decl_error(
            "invalid_delay",
            "queue producer",
            "delay \{requested_ms} ms exceeds the cloudflare cap of 43200000 ms",
            "declare a delay within the cloudflare transport cap",
          ),
        )
      } else {
        Ok(seconds * 1000L)
      }
    }
    CustomQueue(_) => Ok(requested_ms)
  }
}
