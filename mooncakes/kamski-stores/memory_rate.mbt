///|
/// Memory rate-limit and auth-state implementations.
fn prune_events(
  events : Array[Int64],
  window_ms : Int64,
  now_ms : Int64,
) -> Unit {
  let mut i = 0
  while i < events.length() {
    if now_ms - events[i] >= window_ms {
      ignore(events.remove(i))
    } else {
      i += 1
    }
  }
}

///|
fn rate_decision(
  events : Array[Int64],
  limit : Int32,
  window_ms : Int64,
  now_ms : Int64,
) -> RateLimitDecision {
  let count = events.length()
  if count < limit {
    { allowed: true, remaining: limit - count, retry_after_ms: 0L, }
  } else {
    let mut oldest = events[0]
    for event in events {
      if event < oldest {
        oldest = event
      }
    }
    {
      allowed: false,
      remaining: 0,
      retry_after_ms: oldest + window_ms - now_ms,
    }
  }
}

///|
fn check_rate_args(
  key : String,
  limit : Int32,
  window_ms : Int64,
) -> StoreError? {
  if check_non_empty("key", key) is Some(e) {
    return Some(e)
  }
  if limit <= 0 {
    return Some(
      invalid(
        "limit",
        "limit must be positive, got \{limit}",
        "declare a limit of at least 1",
      ),
    )
  }
  check_positive_ms("window_ms", window_ms)
}

///|
pub impl RateLimitStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl RateLimitStore for MemoryStore with fn consume(
  self,
  key,
  limit,
  window_ms,
  now_ms,
) {
  if check_rate_args(key, limit, window_ms) is Some(e) {
    return Err(e)
  }
  let all = self.state.val.rate_events
  let events = match find_index(all, fn(entry) { entry.0 == key }) {
    Some(i) => all[i].1
    None => {
      let fresh : Array[Int64] = []
      all.push((key, fresh))
      evict_oldest(all, self.max_entries)
      fresh
    }
  }
  prune_events(events, window_ms, now_ms)
  let decision = rate_decision(events, limit, window_ms, now_ms)
  if decision.allowed {
    events.push(now_ms)
    Ok({ ..decision, remaining: decision.remaining - 1, })
  } else {
    Ok(decision)
  }
}

///|
pub impl RateLimitStore for MemoryStore with fn peek(
  self,
  key,
  limit,
  window_ms,
  now_ms,
) {
  if check_rate_args(key, limit, window_ms) is Some(e) {
    return Err(e)
  }
  match find_index(self.state.val.rate_events, fn(entry) { entry.0 == key }) {
    None => Ok({ allowed: true, remaining: limit, retry_after_ms: 0L, })
    Some(i) => {
      let events = self.state.val.rate_events[i].1
      prune_events(events, window_ms, now_ms)
      Ok(rate_decision(events, limit, window_ms, now_ms))
    }
  }
}

///|
pub impl RateLimitStore for MemoryStore with fn record(
  self,
  key,
  window_ms,
  now_ms,
) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("window_ms", window_ms) is Some(e) {
    return Err(e)
  }
  let all = self.state.val.rate_events
  match find_index(all, fn(entry) { entry.0 == key }) {
    Some(i) => {
      prune_events(all[i].1, window_ms, now_ms)
      all[i].1.push(now_ms)
    }
    None => {
      all.push((key, [now_ms]))
      evict_oldest(all, self.max_entries)
    }
  }
  Ok(())
}

///|
pub impl RateLimitStore for MemoryStore with fn reset(self, key) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let all = self.state.val.rate_events
  match find_index(all, fn(entry) { entry.0 == key }) {
    Some(i) => ignore(all.remove(i))
    None => ()
  }
  Ok(())
}

///|
pub impl AuthStateStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl AuthStateStore for MemoryStore with fn put(
  self,
  key,
  value,
  ttl_ms,
  now_ms,
) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("ttl_ms", ttl_ms) is Some(e) {
    return Err(e)
  }
  let entries = self.state.val.auth_state
  let stored = (@validation.clone_json(value), now_ms + ttl_ms)
  match find_index(entries, fn(entry) { entry.0 == key }) {
    Some(i) => entries[i] = (key, stored)
    None => {
      entries.push((key, stored))
      evict_oldest(entries, self.max_entries)
    }
  }
  Ok(())
}

///|
pub impl AuthStateStore for MemoryStore with fn take(self, key, now_ms) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let entries = self.state.val.auth_state
  match find_index(entries, fn(entry) { entry.0 == key }) {
    None => Ok(None)
    Some(i) => {
      let (value, expires_at_ms) = entries[i].1
      ignore(entries.remove(i))
      if now_ms >= expires_at_ms {
        Ok(None)
      } else {
        Ok(Some(@validation.clone_json(value)))
      }
    }
  }
}

///|
pub impl AuthStateStore for MemoryStore with fn delete(self, key) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let entries = self.state.val.auth_state
  match find_index(entries, fn(entry) { entry.0 == key }) {
    Some(i) => ignore(entries.remove(i))
    None => ()
  }
  Ok(())
}
