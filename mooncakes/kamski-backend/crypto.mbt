/// Cryptography through WebCrypto (MOONBIT_PLAN): SHA-256, HMAC, and
/// PBKDF2 are the platform's, identical on Workers, Node, and
/// browsers, which is what makes the transport caps in A-12 mean
/// something. The async boundary of dispatch and auth exists partly
/// because `crypto.subtle` is async. Constant-time comparison and
/// base64url are short pure functions owned here.

///|
fn bytes_from_fixed(raw : FixedArray[Int32]) -> Bytes {
  let out : Array[Byte] = []
  for i in 0..<raw.length() {
    out.push(raw[i].to_byte())
  }
  Bytes::from_array(out[:])
}

///|
extern "js" fn js_sha256(data : Bytes) -> @js_async.Promise[FixedArray[Int32]] =
  #| (data) => crypto.subtle.digest('SHA-256', data).then(b => Array.from(new Uint8Array(b)))

///|
pub async fn sha256(data : Bytes) -> Bytes {
  bytes_from_fixed(js_sha256(data).wait())
}

///|
pub async fn sha256_hex(data : Bytes) -> String {
  @hex.encode(sha256(data)[:])
}

///|
extern "js" fn js_hmac_sha256(
  key : Bytes,
  data : Bytes,
) -> @js_async.Promise[FixedArray[Int32]] =
  #| (key, data) => crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']).then(k => crypto.subtle.sign('HMAC', k, data)).then(b => Array.from(new Uint8Array(b)))

///|
pub async fn hmac_sha256(key : Bytes, data : Bytes) -> Bytes {
  bytes_from_fixed(js_hmac_sha256(key, data).wait())
}

///|
extern "js" fn js_pbkdf2(
  password : Bytes,
  salt : Bytes,
  iterations : Int32,
  bits : Int32,
) -> @js_async.Promise[FixedArray[Int32]] =
  #| (password, salt, iterations, bits) => crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']).then(k => crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, k, bits)).then(b => Array.from(new Uint8Array(b)))

///|
/// PBKDF2-HMAC-SHA256 through WebCrypto. A runtime rejection (for
/// example a Workers iteration cap) raises; callers that declared a
/// transport name the cap when they rethrow (A-12).
pub async fn pbkdf2_sha256(
  password : Bytes,
  salt : Bytes,
  iterations : Int32,
  hash_bytes : Int32,
) -> Bytes {
  bytes_from_fixed(js_pbkdf2(password, salt, iterations, hash_bytes * 8).wait())
}

///|
extern "js" fn js_random_bytes(count : Int32) -> FixedArray[Int32] =
  #| (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a); }

///|
/// Platform CSPRNG bytes (X-04). Injection seams take a function of
/// this shape where a test needs fixed randomness.
pub fn random_bytes(count : Int32) -> Bytes {
  bytes_from_fixed(js_random_bytes(count))
}

///|
pub fn random_hex(count : Int32) -> String {
  @hex.encode(random_bytes(count)[:])
}

///|
/// A version 4 UUID from the CSPRNG, the session id shape (A-01).
pub fn random_uuid() -> String {
  let raw = random_bytes(16)
  let bytes : Array[Byte] = []
  for i in 0..<16 {
    bytes.push(raw[i])
  }
  bytes[6] = ((bytes[6].to_int() & 0x0f) | 0x40).to_byte()
  bytes[8] = ((bytes[8].to_int() & 0x3f) | 0x80).to_byte()
  let hex = @hex.encode(Bytes::from_array(bytes[:])[:])
  hex[0:8].to_owned() +
  "-" +
  hex[8:12].to_owned() +
  "-" +
  hex[12:16].to_owned() +
  "-" +
  hex[16:20].to_owned() +
  "-" +
  hex[20:32].to_owned()
}

///|
pub fn is_uuid(text : String) -> Bool {
  let chars = text.to_array()
  if chars.length() != 36 {
    return false
  }
  for i, c in chars {
    if i == 8 || i == 13 || i == 18 || i == 23 {
      if c != '-' {
        return false
      }
    } else if !c.is_ascii_hexdigit() {
      return false
    }
  }
  true
}

///|
/// Base64url without padding, the cookie and token encoding.
pub fn base64url_encode(data : Bytes) -> String {
  let encoded = @base64.encode(data[:], padding=false)
  let chars = encoded
    .to_array()
    .map(fn(c) { if c == '+' { '-' } else if c == '/' { '_' } else { c } })
  String::from_array(chars)
}

///|
pub fn base64url_decode(text : String) -> Bytes? {
  if text.is_empty() ||
    !text.all(fn(c) {
      (c.is_ascii_alphabetic() || c.is_ascii_digit()) || c == '-' || c == '_'
    }) {
    return None
  }
  let standard = String::from_array(
    text
    .to_array()
    .map(fn(c) { if c == '-' { '+' } else if c == '_' { '/' } else { c } }),
  )
  let remainder = standard.length() % 4
  if remainder == 1 {
    return None
  }
  let padded = if remainder == 0 {
    standard
  } else {
    standard + String::from_array(Array::makei(4 - remainder, fn(_) { '=' }))
  }
  Some(@base64.decode(padded)) catch {
    _ => None
  }
}

///|
/// Constant-time equality for signatures and tokens. Length
/// difference is folded in without an early exit on content.
pub fn constant_time_equal(a : Bytes, b : Bytes) -> Bool {
  let mut diff = a.length() ^ b.length()
  let limit = if a.length() > b.length() { a.length() } else { b.length() }
  for i in 0..<limit {
    let x = if i < a.length() { a[i].to_int() } else { 0 }
    let y = if i < b.length() { b[i].to_int() } else { 0 }
    diff = diff | (x ^ y)
  }
  diff == 0
}

///|
pub fn constant_time_equal_text(a : String, b : String) -> Bool {
  constant_time_equal(@utf8.encode(a), @utf8.encode(b))
}
