///|
/// Memory password reset/change implementations (SPEC A-18). Each
/// operation mutates tokens, credential, epoch, and mail in one
/// step inside the process; the declared atomicity stays
/// single-process.
fn remove_user_tokens(state : MemoryState, user_id : String) -> Unit {
  let mut i = 0
  while i < state.reset_tokens.length() {
    if state.reset_tokens[i].user_id == user_id {
      ignore(state.reset_tokens.remove(i))
    } else {
      i += 1
    }
  }
}

///|
fn write_credential(
  state : MemoryState,
  user_id : String,
  password_hash : String,
) -> Int64 {
  match find_index(state.credentials, fn(c) { c.user_id == user_id }) {
    Some(i) => {
      let epoch = state.credentials[i].epoch + 1L
      state.credentials[i] = {
        user_id,
        password_hash: Some(password_hash),
        epoch,
      }
      epoch
    }
    None => {
      state.credentials.push({
        user_id,
        password_hash: Some(password_hash),
        epoch: 1L,
      })
      1L
    }
  }
}

///|
fn find_credential(state : MemoryState, user_id : String) -> CredentialRecord? {
  match find_index(state.credentials, fn(c) { c.user_id == user_id }) {
    Some(i) => Some(state.credentials[i])
    None => None
  }
}

///|
pub impl PasswordResetStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl PasswordResetStore for MemoryStore with fn atomicity(_self) {
  SingleProcess
}

///|
pub impl PasswordResetStore for MemoryStore with fn issue(
  self,
  user_id,
  token_hash,
  expires_at_ms,
  now_ms,
  mail,
) {
  if check_non_empty("user_id", user_id) is Some(e) {
    return Err(e)
  }
  if check_non_empty("token_hash", token_hash) is Some(e) {
    return Err(e)
  }
  if expires_at_ms <= now_ms {
    return Err(
      invalid(
        "expires_at_ms", "expires_at_ms must be after now", "pass an expiry in the future",
      ),
    )
  }
  if mail is Some(entry) && check_mail_entry(entry) is Some(e) {
    return Err(e)
  }
  let state = self.state.val
  remove_user_tokens(state, user_id)
  state.reset_tokens.push({
    token_hash,
    user_id,
    created_at_ms: now_ms,
    expires_at_ms,
  })
  evict_oldest(state.reset_tokens, self.max_entries)
  if mail is Some(entry) {
    match insert_mail(state, self.max_entries, entry) {
      Ok(_) => ()
      Err(e) => return Err(e)
    }
  }
  Ok(())
}

///|
pub impl PasswordResetStore for MemoryStore with fn redeem(
  self,
  token_hash,
  new_password_hash,
  now_ms,
) {
  if check_non_empty("token_hash", token_hash) is Some(e) {
    return Err(e)
  }
  if check_non_empty("new_password_hash", new_password_hash) is Some(e) {
    return Err(e)
  }
  let state = self.state.val
  match find_index(state.reset_tokens, fn(t) { t.token_hash == token_hash }) {
    None => Ok(None)
    Some(i) => {
      let token = state.reset_tokens[i]
      if now_ms >= token.expires_at_ms {
        ignore(state.reset_tokens.remove(i))
        Ok(None)
      } else {
        remove_user_tokens(state, token.user_id)
        ignore(write_credential(state, token.user_id, new_password_hash))
        Ok(Some(token.user_id))
      }
    }
  }
}

///|
pub impl PasswordResetStore for MemoryStore with fn invalidate_user(
  self,
  user_id,
) {
  if check_non_empty("user_id", user_id) is Some(e) {
    return Err(e)
  }
  remove_user_tokens(self.state.val, user_id)
  Ok(())
}

///|
pub impl PasswordResetStore for MemoryStore with fn get_credential(
  self,
  user_id,
) {
  if check_non_empty("user_id", user_id) is Some(e) {
    return Err(e)
  }
  Ok(find_credential(self.state.val, user_id))
}

///|
pub impl PasswordResetStore for MemoryStore with fn put_credential(self, record) {
  if check_non_empty("user_id", record.user_id) is Some(e) {
    return Err(e)
  }
  let state = self.state.val
  match find_index(state.credentials, fn(c) { c.user_id == record.user_id }) {
    Some(i) => state.credentials[i] = record
    None => {
      state.credentials.push(record)
      evict_oldest(state.credentials, self.max_entries)
    }
  }
  Ok(())
}

///|
pub impl PasswordChangeStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl PasswordChangeStore for MemoryStore with fn atomicity(_self) {
  SingleProcess
}

///|
pub impl PasswordChangeStore for MemoryStore with fn change(
  self,
  user_id,
  expected_hash,
  new_password_hash,
  _now_ms,
) {
  if check_non_empty("user_id", user_id) is Some(e) {
    return Err(e)
  }
  if check_non_empty("new_password_hash", new_password_hash) is Some(e) {
    return Err(e)
  }
  let state = self.state.val
  let current_hash = match find_credential(state, user_id) {
    Some(record) => record.password_hash
    None => None
  }
  if current_hash != expected_hash {
    return Ok(CredentialChanged)
  }
  let epoch = write_credential(state, user_id, new_password_hash)
  remove_user_tokens(state, user_id)
  Ok(Changed(epoch))
}

///|
pub impl PasswordChangeStore for MemoryStore with fn get_credential(
  self,
  user_id,
) {
  if check_non_empty("user_id", user_id) is Some(e) {
    return Err(e)
  }
  Ok(find_credential(self.state.val, user_id))
}
