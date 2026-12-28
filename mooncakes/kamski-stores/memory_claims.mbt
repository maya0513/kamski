///|
/// Memory claim implementations (SPEC S-04, S-05). Eviction under
/// the entry cap removes the record whose expiry is nearest.
fn evict_nearest_expiry_idempotency(
  records : Array[IdempotencyRecord],
  capacity : Int32,
) -> Unit {
  while records.length() > capacity {
    let mut nearest = 0
    for i, record in records {
      if record.expires_at_ms < records[nearest].expires_at_ms {
        nearest = i
      }
    }
    ignore(records.remove(nearest))
  }
}

///|
fn evict_nearest_expiry_dedupe(
  records : Array[JobDedupeRecord],
  capacity : Int32,
) -> Unit {
  while records.length() > capacity {
    let mut nearest = 0
    for i, record in records {
      if record.expires_at_ms < records[nearest].expires_at_ms {
        nearest = i
      }
    }
    ignore(records.remove(nearest))
  }
}

///|
pub impl IdempotencyStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl IdempotencyStore for MemoryStore with fn claim(
  self,
  key,
  claim_id,
  fingerprint,
  pending_ttl_ms,
  now_ms,
) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  if check_non_empty("claim_id", claim_id) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("pending_ttl_ms", pending_ttl_ms) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.idempotency
  match find_index(records, fn(r) { r.key == key }) {
    Some(i) if now_ms < records[i].expires_at_ms =>
      Ok(Existing(records[i].clone()))
    existing => {
      if existing is Some(i) {
        ignore(records.remove(i))
      }
      records.push({
        key,
        claim_id,
        fingerprint,
        completed: false,
        response: None,
        created_at_ms: now_ms,
        expires_at_ms: now_ms + pending_ttl_ms,
      })
      evict_nearest_expiry_idempotency(records, self.max_entries)
      Ok(Won)
    }
  }
}

///|
pub impl IdempotencyStore for MemoryStore with fn complete(
  self,
  key,
  claim_id,
  response,
  retain_ms,
  now_ms,
) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  if retain_ms < 0L {
    return Err(
      invalid(
        "retain_ms", "retain_ms must not be negative", "pass retain_ms >= 0; zero completes without retaining",
      ),
    )
  }
  let records = self.state.val.idempotency
  match find_index(records, fn(r) { r.key == key }) {
    None => Ok(false)
    Some(i) => {
      let record = records[i]
      if record.claim_id != claim_id ||
        record.completed ||
        now_ms >= record.expires_at_ms {
        Ok(false)
      } else if retain_ms == 0L {
        ignore(records.remove(i))
        Ok(true)
      } else {
        records[i] = {
          ..record,
          completed: true,
          response: Some(response.clone()),
          expires_at_ms: now_ms + retain_ms,
        }
        Ok(true)
      }
    }
  }
}

///|
pub impl IdempotencyStore for MemoryStore with fn release(self, key, claim_id) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.idempotency
  match find_index(records, fn(r) { r.key == key }) {
    Some(i) if records[i].claim_id == claim_id && !records[i].completed => {
      ignore(records.remove(i))
      Ok(true)
    }
    _ => Ok(false)
  }
}

///|
pub impl IdempotencyStore for MemoryStore with fn get(self, key, now_ms) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.idempotency
  match find_index(records, fn(r) { r.key == key }) {
    None => Ok(None)
    Some(i) =>
      if now_ms >= records[i].expires_at_ms {
        ignore(records.remove(i))
        Ok(None)
      } else {
        Ok(Some(records[i].clone()))
      }
  }
}

///|
pub impl JobDedupeStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl JobDedupeStore for MemoryStore with fn claim(
  self,
  key,
  claim_id,
  fingerprint,
  job_id,
  ttl_ms,
  now_ms,
) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  if check_non_empty("claim_id", claim_id) is Some(e) {
    return Err(e)
  }
  if check_non_empty("job_id", job_id) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("ttl_ms", ttl_ms) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.job_dedupe
  match find_index(records, fn(r) { r.key == key }) {
    Some(i) if now_ms < records[i].expires_at_ms =>
      Ok(JobClaimOutcome::Existing(records[i]))
    existing => {
      if existing is Some(i) {
        ignore(records.remove(i))
      }
      records.push({
        key,
        claim_id,
        fingerprint,
        job_id,
        created_at_ms: now_ms,
        expires_at_ms: now_ms + ttl_ms,
      })
      evict_nearest_expiry_dedupe(records, self.max_entries)
      Ok(JobClaimOutcome::Won)
    }
  }
}

///|
pub impl JobDedupeStore for MemoryStore with fn release(self, key, claim_id) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.job_dedupe
  match find_index(records, fn(r) { r.key == key }) {
    Some(i) if records[i].claim_id == claim_id => {
      ignore(records.remove(i))
      Ok(true)
    }
    _ => Ok(false)
  }
}

///|
pub impl JobDedupeStore for MemoryStore with fn get(self, key, now_ms) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let records = self.state.val.job_dedupe
  match find_index(records, fn(r) { r.key == key }) {
    None => Ok(None)
    Some(i) =>
      if now_ms >= records[i].expires_at_ms {
        ignore(records.remove(i))
        Ok(None)
      } else {
        Ok(Some(records[i]))
      }
  }
}
