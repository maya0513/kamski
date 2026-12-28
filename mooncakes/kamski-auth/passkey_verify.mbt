/// Passkey assertion verification (A-20): ES256 and RS256 through
/// WebCrypto. Only verification lives here; no private-key
/// operation is implemented, and attestation formats other than
/// `none` with an empty statement are rejected without being
/// trusted or verified.

///|
pub(all) struct PasskeyCredential {
  credential_id : String
  public_key_cose : Bytes
  sign_count : Int64
  user_id : String
}

///|
pub fn passkey_credential(
  credential_id~ : String,
  public_key_cose~ : Bytes,
  user_id~ : String,
  sign_count~ : Int64 = 0L,
) -> PasskeyCredential {
  { credential_id, public_key_cose, sign_count, user_id, }
}

///|
extern "js" fn js_verify_es256(
  x : Bytes,
  y : Bytes,
  signature : Bytes,
  data : Bytes,
) -> @js_async.Promise[Bool] =
  #| (x, y, signature, data) => { const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64(x), y: b64(y) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']).then(k => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, signature, data)).catch(() => false); }

///|
extern "js" fn js_verify_rs256(
  n : Bytes,
  e : Bytes,
  signature : Bytes,
  data : Bytes,
) -> @js_async.Promise[Bool] =
  #| (n, e, signature, data) => { const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); return crypto.subtle.importKey('jwk', { kty: 'RSA', n: b64(n), e: b64(e) }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']).then(k => crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, signature, data)).catch(() => false); }

///|
/// Converts a DER ECDSA signature to the raw r||s form WebCrypto
/// expects. Anything malformed is None.
fn der_to_raw(signature : Bytes) -> Bytes? {
  if signature.length() < 8 || signature[0].to_int() != 0x30 {
    return None
  }
  let mut pos = 2
  if signature[1].to_int() >= 0x80 {
    // Long-form length: only the one-byte form is plausible here.
    if signature[1].to_int() != 0x81 || signature.length() < 9 {
      return None
    }
    pos = 3
  }
  let read_integer = fn(start : Int32) -> (Bytes, Int32)? {
    if start + 2 > signature.length() || signature[start].to_int() != 0x02 {
      return None
    }
    let length = signature[start + 1].to_int()
    if length == 0 || length > 33 || start + 2 + length > signature.length() {
      return None
    }
    let raw : Array[Byte] = []
    for i in 0..<length {
      raw.push(signature[start + 2 + i])
    }
    // Strip a leading zero, then left-pad to 32 bytes.
    let mut offset = 0
    while offset < raw.length() - 1 && raw[offset].to_int() == 0 {
      offset += 1
    }
    if raw.length() - offset > 32 {
      return None
    }
    let out : Array[Byte] = []
    for _ in 0..<(32 - (raw.length() - offset)) {
      out.push((0).to_byte())
    }
    for i in offset..<raw.length() {
      out.push(raw[i])
    }
    Some((Bytes::from_array(out[:]), start + 2 + length))
  }
  guard read_integer(pos) is Some((r, next)) else { return None }
  guard read_integer(next) is Some((s, end)) else { return None }
  if end != signature.length() {
    return None
  }
  let out : Array[Byte] = []
  for byte in r {
    out.push(byte)
  }
  for byte in s {
    out.push(byte)
  }
  Some(Bytes::from_array(out[:]))
}

///|
/// Verifies one assertion signature against the COSE public key.
/// ES256 is COSE alg -7 (EC2, P-256), RS256 is alg -257 (RSA).
/// Any other key shape is false, not an error to distinguish.
pub async fn verify_passkey_assertion(
  public_key_cose : Bytes,
  signature : Bytes,
  signed_data : Bytes,
) -> Bool {
  guard cbor_decode(public_key_cose) is Some(key) else { return false }
  let kty = key.map_get(CborInt(1L)).bind(fn(v) { v.as_int() })
  let alg = key.map_get(CborInt(3L)).bind(fn(v) { v.as_int() })
  match (kty, alg) {
    (Some(2L), Some(-7L)) => {
      let curve = key.map_get(CborInt(-1L)).bind(fn(v) { v.as_int() })
      let x = key.map_get(CborInt(-2L)).bind(fn(v) { v.as_bytes() })
      let y = key.map_get(CborInt(-3L)).bind(fn(v) { v.as_bytes() })
      match (curve, x, y, der_to_raw(signature)) {
        (Some(1L), Some(x), Some(y), Some(raw)) if x.length() == 32 &&
          y.length() == 32 => js_verify_es256(x, y, raw, signed_data).wait()
        _ => false
      }
    }
    (Some(3L), Some(-257L)) => {
      let n = key.map_get(CborInt(-1L)).bind(fn(v) { v.as_bytes() })
      let e = key.map_get(CborInt(-2L)).bind(fn(v) { v.as_bytes() })
      match (n, e) {
        (Some(n), Some(e)) if n.length() >= 128 =>
          js_verify_rs256(n, e, signature, signed_data).wait()
        _ => false
      }
    }
    _ => false
  }
}

///|
pub(all) struct AuthenticatorData {
  rp_id_hash : Bytes
  flags : Int32
  sign_count : Int64
  credential_id : Bytes?
  public_key_cose : Bytes?
}

///|
/// Parses authenticator data, including attested credential data
/// when the AT flag is set. Trailing bytes reject the input.
pub fn parse_authenticator_data(data : Bytes) -> AuthenticatorData? {
  if data.length() < 37 {
    return None
  }
  let rp_id_hash : Array[Byte] = []
  for i in 0..<32 {
    rp_id_hash.push(data[i])
  }
  let flags = data[32].to_int()
  let mut sign_count : Int64 = 0L
  for i in 33..<37 {
    sign_count = sign_count * 256L + data[i].to_int().to_int64()
  }
  let mut credential_id : Bytes? = None
  let mut public_key_cose : Bytes? = None
  let mut pos = 37
  if (flags & 0x40) != 0 {
    // AAGUID (16) then credential id length (2, big-endian).
    if data.length() < 55 {
      return None
    }
    let id_length = data[53].to_int() * 256 + data[54].to_int()
    if id_length == 0 || 55 + id_length > data.length() {
      return None
    }
    let id : Array[Byte] = []
    for i in 0..<id_length {
      id.push(data[55 + i])
    }
    credential_id = Some(Bytes::from_array(id[:]))
    pos = 55 + id_length
    // The COSE key is one CBOR value; find its extent by decoding
    // prefixes is wasteful, so decode the rest and require the
    // reader to land exactly at the end via cbor_decode on the
    // remaining bytes.
    let rest : Array[Byte] = []
    for i in pos..<data.length() {
      rest.push(data[i])
    }
    let rest_bytes = Bytes::from_array(rest[:])
    guard cbor_decode(rest_bytes) is Some(_) else { return None }
    public_key_cose = Some(rest_bytes)
    pos = data.length()
  }
  if pos != data.length() {
    return None
  }
  Some({
    rp_id_hash: Bytes::from_array(rp_id_hash[:]),
    flags,
    sign_count,
    credential_id,
    public_key_cose,
  })
}

///|
/// The attestation object check (A-20): format `none` and an empty
/// statement, or rejection without further trust. Returns the
/// authenticator data bytes on success.
pub fn check_none_attestation(attestation_object : Bytes) -> Bytes? {
  guard cbor_decode(attestation_object) is Some(object) else { return None }
  let fmt = object.map_get(CborText("fmt")).bind(fn(v) { v.as_text() })
  let att_stmt = object.map_get(CborText("attStmt"))
  let auth_data = object
    .map_get(CborText("authData"))
    .bind(fn(v) { v.as_bytes() })
  match (fmt, att_stmt, auth_data) {
    (Some("none"), Some(CborMap([])), Some(auth_data)) => Some(auth_data)
    _ => None
  }
}
