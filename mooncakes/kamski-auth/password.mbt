/// Password hashing (A-11..A-13): PBKDF2-HMAC-SHA256 through
/// WebCrypto, stored as `pbkdf2-sha256$<iterations>$<salt>$<hash>`.
/// The declaration names its transport because the iteration cap is
/// the transport's: Workers caps at 100000, Node declares 600000
/// or more. Nothing is weakened to fit an unnamed runtime.

///|
#derive(Eq, Debug)
pub(all) enum PasswordTransport {
  WorkersTransport
  NodeTransport
}

///|
pub fn PasswordTransport::to_string(self : PasswordTransport) -> String {
  match self {
    WorkersTransport => "workers"
    NodeTransport => "node"
  }
}

///|
pub(all) enum PasswordFailure {
  WorkersCapExceeded(Int32, Int32)
  DeriveFailed(String)
}

///|
pub fn PasswordFailure::message(self : PasswordFailure) -> String {
  match self {
    WorkersCapExceeded(iterations, cap) =>
      "stored password needs \{iterations} PBKDF2 iterations, above the workers cap of \{cap}; verify it on a node transport and rehash within the cap"
    DeriveFailed(message) => message
  }
}

///|
pub struct PasswordHasher {
  transport : PasswordTransport?
  iterations : Int32
  salt_bytes : Int32
  hash_bytes : Int32
  random : (Int32) -> Bytes
}

///|
pub fn password_hasher(
  transport~ : PasswordTransport? = None,
  iterations~ : Int32? = None,
  salt_bytes~ : Int32 = 16,
  hash_bytes~ : Int32 = 32,
  random~ : (Int32) -> Bytes = @backend.random_bytes,
) -> Result[PasswordHasher, @validation.DeclarationError] {
  let location = "password hasher"
  let declared_iterations = match iterations {
    Some(value) => value
    None =>
      match transport {
        Some(NodeTransport) => 600000
        _ => 100000
      }
  }
  if declared_iterations < 1 || declared_iterations > 10000000 {
    return Err(
      decl_error(
        "invalid_password_hasher",
        location,
        "iterations \{declared_iterations} is outside 1 to 10000000",
        "declare an iteration count within range",
      ),
    )
  }
  match transport {
    Some(WorkersTransport) =>
      if declared_iterations > 100000 {
        return Err(
          decl_error(
            "invalid_password_hasher",
            location,
            "iterations \{declared_iterations} exceeds the workers cap of 100000",
            "declare at most 100000 iterations for the workers transport, or name the node transport",
          ),
        )
      }
    Some(NodeTransport) => ()
    None =>
      if declared_iterations > 100000 {
        return Err(
          decl_error(
            "invalid_password_hasher",
            location,
            "iterations \{declared_iterations} exceeds 100000 with no transport named",
            "name the transport: workers caps at 100000, node declares 600000 or more",
          ),
        )
      }
  }
  if salt_bytes < 8 || salt_bytes > 64 {
    return Err(
      decl_error(
        "invalid_password_hasher",
        location,
        "saltBytes \{salt_bytes} is outside 8 to 64",
        "declare a salt length within range",
      ),
    )
  }
  if hash_bytes < 16 || hash_bytes > 64 {
    return Err(
      decl_error(
        "invalid_password_hasher",
        location,
        "hashBytes \{hash_bytes} is outside 16 to 64",
        "declare a hash length within range",
      ),
    )
  }
  Ok({
    transport,
    iterations: declared_iterations,
    salt_bytes,
    hash_bytes,
    random,
  })
}

///|
pub fn PasswordHasher::iterations(self : PasswordHasher) -> Int32 {
  self.iterations
}

///|
async fn PasswordHasher::derive_key(
  self : PasswordHasher,
  password : String,
  salt : Bytes,
  iterations : Int32,
  hash_bytes : Int32,
) -> Result[Bytes, PasswordFailure] {
  Ok(
    @backend.pbkdf2_sha256(@utf8.encode(password), salt, iterations, hash_bytes),
  ) catch {
    error =>
      Err(
        DeriveFailed(
          "PBKDF2 derivation at \{iterations} iterations was refused by the runtime" +
          (match self.transport {
            Some(WorkersTransport) => " (workers cap 100000)"
            Some(NodeTransport) => " (node transport)"
            None => ""
          }) +
          ": \{error}",
        ),
      )
  }
}

///|
pub async fn PasswordHasher::hash(
  self : PasswordHasher,
  password : String,
) -> Result[String, PasswordFailure] {
  let salt = (self.random)(self.salt_bytes)
  match self.derive_key(password, salt, self.iterations, self.hash_bytes) {
    Err(failure) => Err(failure)
    Ok(derived) =>
      Ok(
        "pbkdf2-sha256$\{self.iterations}$" +
        @base64.encode(salt[:]) +
        "$" +
        @base64.encode(derived[:]),
      )
  }
}

///|
priv struct StoredHash {
  iterations : Int32
  salt : Bytes
  hash : Bytes
}

///|
fn parse_stored(stored : String) -> StoredHash? {
  let parts = stored.split("$").map(fn(part) { part.to_owned() }).collect()
  if parts.length() != 4 || parts[0] != "pbkdf2-sha256" {
    return None
  }
  let iterations = match parse_positive_int(parts[1]) {
    Some(value) => value
    None => return None
  }
  let salt = @base64.decode(parts[2]) catch { _ => return None }
  let hash = @base64.decode(parts[3]) catch { _ => return None }
  if salt.length() == 0 || hash.length() == 0 {
    return None
  }
  Some({ iterations, salt, hash, })
}

///|
fn parse_positive_int(text : String) -> Int32? {
  if text.is_empty() || !text.all(fn(c) { c.is_ascii_digit() }) {
    return None
  }
  let mut value : Int64 = 0L
  for c in text.to_array() {
    value = value * 10L + (c.to_int() - '0'.to_int()).to_int64()
    if value > 100000000L {
      return None
    }
  }
  if value < 1L {
    None
  } else {
    Some(value.to_int())
  }
}

///|
/// Verifies against the stored parameters, so older hashes keep
/// working. A malformed stored value is false, never a throw, and
/// costs a dummy derivation so timing does not distinguish it
/// (A-11). A stored value above the Workers cap is the one error,
/// naming the cap and the remedy (A-12).
pub async fn PasswordHasher::verify(
  self : PasswordHasher,
  password : String,
  stored : String,
) -> Result[Bool, PasswordFailure] {
  match parse_stored(stored) {
    None => {
      ignore(self.verify_dummy(password))
      Ok(false)
    }
    Some(parsed) => {
      if self.transport == Some(WorkersTransport) && parsed.iterations > 100000 {
        return Err(WorkersCapExceeded(parsed.iterations, 100000))
      }
      match
        self.derive_key(
          password,
          parsed.salt,
          parsed.iterations,
          parsed.hash.length(),
        ) {
        Err(failure) => Err(failure)
        Ok(derived) => Ok(@backend.constant_time_equal(derived, parsed.hash))
      }
    }
  }
}

///|
/// Same cost as a real verification, always false, for unknown
/// accounts (A-10, A-11).
pub async fn PasswordHasher::verify_dummy(
  self : PasswordHasher,
  password : String,
) -> Bool {
  let salt = Bytes::from_array(
    Array::makei(self.salt_bytes, fn(_) { (0).to_byte() })[:],
  )
  ignore(self.derive_key(password, salt, self.iterations, self.hash_bytes))
  false
}

///|
/// True when the stored value is weaker than the declaration, or
/// above the Workers cap and must come back within it. A stronger
/// stored value is never downgraded (A-11).
pub fn PasswordHasher::needs_rehash(
  self : PasswordHasher,
  stored : String,
) -> Bool {
  match parse_stored(stored) {
    None => true
    Some(parsed) =>
      parsed.iterations < self.iterations ||
      parsed.salt.length() < self.salt_bytes ||
      parsed.hash.length() < self.hash_bytes ||
      (self.transport == Some(WorkersTransport) && parsed.iterations > 100000)
  }
}

///|
/// The password policy as an input schema (A-13), enforced before
/// any token is spent on the attempt.
pub fn password_policy_schema(
  min_length~ : Int32,
  max_length~ : Int32,
) -> Result[@validation.Schema, @validation.DeclarationError] {
  if min_length < 1 || max_length < min_length {
    return Err(
      decl_error(
        "invalid_password_policy",
        "password policy",
        "minLength \{min_length} and maxLength \{max_length} do not form a positive range",
        "declare 1 <= minLength <= maxLength",
      ),
    )
  }
  @validation.string_schema(min_length~, max_length~)
}
