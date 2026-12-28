/// Schedule declarations (B-44): a job, a UTC cron expression, and a
/// payload snapshot, delivered through the queue by default or
/// directly inside the tick.

///|
#derive(Eq, Debug)
pub(all) enum ScheduleDelivery {
  QueueDelivery
  DirectDelivery
}

///|
#derive(Eq, Debug)
pub(all) enum ScheduleOverlap {
  AllowOverlap
  SkipOverlap
}

///|
#derive(Eq, Debug)
pub(all) enum ScheduleCatchUp {
  SkipCatchUp
  LatestCatchUp
}

///|
pub struct ScheduleDecl {
  id : String?
  job : String
  cron : CronExpr
  payload : @json.Json
  delivery : ScheduleDelivery
  overlap : ScheduleOverlap
  catch_up : ScheduleCatchUp
}

///|
pub fn schedule_decl(
  job~ : String,
  cron~ : CronExpr,
  payload~ : @json.Json,
  id~ : String? = None,
  delivery~ : ScheduleDelivery = QueueDelivery,
  overlap~ : ScheduleOverlap = AllowOverlap,
  catch_up~ : ScheduleCatchUp = SkipCatchUp,
) -> ScheduleDecl {
  {
    id,
    job,
    cron,
    payload: @validation.clone_json(payload),
    delivery,
    overlap,
    catch_up,
  }
}

///|
/// Occurrence identity base: the declared id, or `<job>:<cron>`
/// (B-44).
pub fn ScheduleDecl::identity(self : ScheduleDecl) -> String {
  match self.id {
    Some(id) => id
    None => self.job + ":" + self.cron.source()
  }
}

///|
pub(all) enum JobFailure {
  JobDeclaration(@validation.DeclarationError)
  JobStore(@stores.StoreError)
  JobSend(String)
}

///|
pub fn JobFailure::message(self : JobFailure) -> String {
  match self {
    JobDeclaration(error) => error.message()
    JobStore(error) => error.message()
    JobSend(message) => message
  }
}

///|
pub(all) enum EnqueueResult {
  Enqueued(String, Int64)
  DuplicateEnqueue(String)
}

///|
pub(all) struct DeadLetter {
  attempts : Int32
  dead_at_ms : Int64
  error_name : String
  id : String
  idempotency_key : String?
  name : String
  payload : @json.Json
  schedule_id : String?
  scheduled_at_ms : Int64?
}

///|
/// The dead letter wire shape (B-41), exactly these keys.
pub fn DeadLetter::to_json(self : DeadLetter) -> @json.Json {
  @validation.json_object([
    ("attempts", @json.Json::number(self.attempts.to_double())),
    ("deadAt", @json.Json::number(self.dead_at_ms.to_double())),
    ("errorName", @json.Json::string(self.error_name)),
    ("id", @json.Json::string(self.id)),
    (
      "idempotencyKey",
      match self.idempotency_key {
        Some(key) => @json.Json::string(key)
        None => @json.Json::null()
      },
    ),
    ("name", @json.Json::string(self.name)),
    ("payload", @validation.clone_json(self.payload)),
    (
      "scheduleId",
      match self.schedule_id {
        Some(id) => @json.Json::string(id)
        None => @json.Json::null()
      },
    ),
    (
      "scheduledAt",
      match self.scheduled_at_ms {
        Some(at) => @json.Json::number(at.to_double())
        None => @json.Json::null()
      },
    ),
  ])
}

///|
pub(all) struct TickReport {
  ran : Int32
  succeeded : Int32
  retried : Int32
  dead_lettered : Int32
  dropped : Int32
  fired_schedules : Int32
}

///|
pub(all) enum FireResult {
  Fired(String)
  DuplicateFire
  DroppedOverlap
}
