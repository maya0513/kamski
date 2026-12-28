///|
/// Claim contracts: endpoint idempotency (SPEC S-04) and job dedupe
/// (S-05). A claim is one atomic step with exactly one winner;
/// duplicates see the winner's record. Complete and release only
/// take effect from the winning claim, so a lease-expired old claim
/// cannot overwrite or free a newer claim. Entry caps evict the
/// record whose expiry is nearest.
#derive(Eq, Debug)
pub(all) struct StoredResponse {
  status : Int32
  headers : @core.Headers
  body : Bytes
}

///|
pub fn StoredResponse::clone(self : StoredResponse) -> StoredResponse {
  self
}

///|
#derive(Eq, Debug)
pub(all) struct IdempotencyRecord {
  key : String
  claim_id : String
  fingerprint : String
  completed : Bool
  response : StoredResponse?
  created_at_ms : Int64
  expires_at_ms : Int64
}

///|
pub fn IdempotencyRecord::clone(self : IdempotencyRecord) -> IdempotencyRecord {
  { ..self, response: self.response.map(fn(r) { r.clone() }), }
}

///|
pub(all) enum ClaimOutcome {
  Won
  Existing(IdempotencyRecord)
}

///|
pub(open) trait IdempotencyStore {
  fn scope(Self) -> Scope
  async fn claim(Self, String, String, String, Int64, Int64) -> Result[
    ClaimOutcome,
    StoreError,
  ]
  async fn complete(Self, String, String, StoredResponse, Int64, Int64) -> Result[
    Bool,
    StoreError,
  ]
  async fn release(Self, String, String) -> Result[Bool, StoreError]
  async fn get(Self, String, Int64) -> Result[IdempotencyRecord?, StoreError]
}

///|
#derive(Eq, Debug)
pub(all) struct JobDedupeRecord {
  key : String
  claim_id : String
  fingerprint : String
  job_id : String
  created_at_ms : Int64
  expires_at_ms : Int64
}

///|
pub(all) enum JobClaimOutcome {
  Won
  Existing(JobDedupeRecord)
}

///|
pub(open) trait JobDedupeStore {
  fn scope(Self) -> Scope
  async fn claim(Self, String, String, String, String, Int64, Int64) -> Result[
    JobClaimOutcome,
    StoreError,
  ]
  async fn release(Self, String, String) -> Result[Bool, StoreError]
  async fn get(Self, String, Int64) -> Result[JobDedupeRecord?, StoreError]
}
