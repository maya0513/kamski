/// Passkey vectors AV-28 and AV-29. Test keys are generated and
/// used for signing through WebCrypto in the test only; the
/// framework itself never touches a private key (A-20).

///|
extern "js" fn js_es256_keypair() -> @js_async.Promise[String] =
  #| () => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']).then(async (pair) => { const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey); globalThis.__kamski_test_es256 = pair.privateKey; return jwk.x + '.' + jwk.y; })

///|
extern "js" fn js_es256_sign(
  data : Bytes,
) -> @js_async.Promise[FixedArray[Int32]] =
  #| (data) => crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, globalThis.__kamski_test_es256, data).then(b => Array.from(new Uint8Array(b)))

///|
extern "js" fn js_rs256_keypair() -> @js_async.Promise[String] =
  #| () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']).then(async (pair) => { const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey); globalThis.__kamski_test_rs256 = pair.privateKey; return jwk.n + '.' + jwk.e; })

///|
extern "js" fn js_rs256_sign(
  data : Bytes,
) -> @js_async.Promise[FixedArray[Int32]] =
  #| (data) => crypto.subtle.sign('RSASSA-PKCS1-v1_5', globalThis.__kamski_test_rs256, data).then(b => Array.from(new Uint8Array(b)))

///|
fn bytes_of(raw : FixedArray[Int32]) -> Bytes {
  let out : Array[Byte] = []
  for i in 0..<raw.length() {
    out.push(raw[i].to_byte())
  }
  Bytes::from_array(out[:])
}

///|
fn concat_bytes(parts : Array[Bytes]) -> Bytes {
  let out : Array[Byte] = []
  for part in parts {
    for byte in part {
      out.push(byte)
    }
  }
  Bytes::from_array(out[:])
}

///|
fn cbor_head(major : Int32, value : Int32) -> Bytes {
  if value < 24 {
    Bytes::from_array([(major * 32 + value).to_byte()])
  } else if value < 256 {
    Bytes::from_array([(major * 32 + 24).to_byte(), value.to_byte()])
  } else {
    Bytes::from_array([
      (major * 32 + 25).to_byte(),
      (value / 256).to_byte(),
      (value % 256).to_byte(),
    ])
  }
}

///|
fn cbor_int(value : Int32) -> Bytes {
  if value >= 0 {
    cbor_head(0, value)
  } else {
    cbor_head(1, -1 - value)
  }
}

///|
fn cbor_bytes(value : Bytes) -> Bytes {
  concat_bytes([cbor_head(2, value.length()), value])
}

///|
fn cbor_text(value : String) -> Bytes {
  concat_bytes([cbor_head(3, @utf8.encode(value).length()), @utf8.encode(value)])
}

///|
fn cose_es256(x : Bytes, y : Bytes) -> Bytes {
  concat_bytes([
    cbor_head(5, 5),
    cbor_int(1),
    cbor_int(2),
    cbor_int(3),
    cbor_int(-7),
    cbor_int(-1),
    cbor_int(1),
    cbor_int(-2),
    cbor_bytes(x),
    cbor_int(-3),
    cbor_bytes(y),
  ])
}

///|
fn cose_rs256(n : Bytes, e : Bytes) -> Bytes {
  concat_bytes([
    cbor_head(5, 4),
    cbor_int(1),
    cbor_int(3),
    cbor_int(3),
    cbor_int(-257),
    cbor_int(-1),
    cbor_bytes(n),
    cbor_int(-2),
    cbor_bytes(e),
  ])
}

///|
fn raw_to_der(raw : Bytes) -> Bytes {
  let integer = fn(offset : Int32) -> Bytes {
    let mut start = offset
    while start < offset + 31 && raw[start].to_int() == 0 {
      start += 1
    }
    let body : Array[Byte] = []
    if raw[start].to_int() >= 0x80 {
      body.push((0).to_byte())
    }
    for i in start..<(offset + 32) {
      body.push(raw[i])
    }
    concat_bytes([
      Bytes::from_array([(0x02).to_byte(), body.length().to_byte()]),
      Bytes::from_array(body[:]),
    ])
  }
  let body = concat_bytes([integer(0), integer(32)])
  concat_bytes([
    Bytes::from_array([(0x30).to_byte(), body.length().to_byte()]),
    body,
  ])
}

///|
async test "AV-29 ES256 and RS256 verification, tampering rejected" {
  let es = js_es256_keypair().wait().split(".").collect()
  let x = @backend.base64url_decode(es[0].to_owned()).unwrap()
  let y = @backend.base64url_decode(es[1].to_owned()).unwrap()
  let data = @utf8.encode("authenticator-data-and-client-hash")
  let raw = bytes_of(js_es256_sign(data).wait())
  let der = raw_to_der(raw)
  assert_true(verify_passkey_assertion(cose_es256(x, y), der, data))
  assert_false(
    verify_passkey_assertion(cose_es256(x, y), der, @utf8.encode("tampered")),
  )
  let rs = js_rs256_keypair().wait().split(".").collect()
  let n = @backend.base64url_decode(rs[0].to_owned()).unwrap()
  let e = @backend.base64url_decode(rs[1].to_owned()).unwrap()
  let signature = bytes_of(js_rs256_sign(data).wait())
  assert_true(verify_passkey_assertion(cose_rs256(n, e), signature, data))
  assert_false(
    verify_passkey_assertion(
      cose_rs256(n, e),
      signature,
      @utf8.encode("tampered"),
    ),
  )
}

///|
test "CBOR subset rejects indefinite, float, tag, and trailing bytes" {
  assert_true(cbor_decode(b"\x9f\x01\xff") is None)
  assert_true(cbor_decode(b"\xf9\x3c\x00") is None)
  assert_true(cbor_decode(b"\xc0\x01") is None)
  assert_true(cbor_decode(b"\x01\x02") is None)
  assert_true(cbor_decode(b"\xa1\x63fmt\x64none") is Some(_))
}

///|
async test "AV-28 passkey registration then authentication" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let saved : Ref[Array[PasskeyCredential]] = { val: [], }
  let flow = must(
    passkey_flow(
      rp_id="example.com",
      origin="https://example.com",
      manager~,
      state_store=store,
      find_credential=fn(id) {
        let mut found : PasskeyCredential? = None
        for credential in saved.val {
          if credential.credential_id == id {
            found = Some(credential)
          }
        }
        found
      },
      save_credential=fn(credential) {
        saved.val.push(credential)
        Ok(())
      },
      session_for=fn(credential) {
        Some(oauth_identity(user_id=credential.user_id, session_data=obj([])))
      },
    ),
  )
  assert_true(flow.register_endpoint(rate_limits=[]) is Err(_))
  assert_true(flow.authenticate_endpoint(rate_limits=[]) is Err(_))
  let router = must(
    @backend.Router::new([
      must(flow.register_challenge_endpoint()),
      must(flow.register_endpoint(rate_limits=passkey_rate_limits(store))),
      must(flow.authenticate_challenge_endpoint()),
      must(flow.authenticate_endpoint(rate_limits=passkey_rate_limits(store))),
    ]),
  )
  let grant = manager.create(obj([("user_id", str("u1"))]), 0L).unwrap()
  let session_headers = [
    ("host", "example.com"),
    ("origin", "https://example.com"),
    ("x-csrf-token", grant.session.csrf_token),
  ]
  let challenge_response = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Post,
        path="/passkey/register/challenge",
        query="",
        headers=@core.Headers::new(
          concat_headers(session_headers, grant.set_cookies),
        ),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=0L),
  )
  assert_eq(challenge_response.status, 200)
  let challenge = json_string(
    @validation.json_field(
      @json.parse(challenge_response.body_text()),
      "challenge",
    ),
  ).unwrap()
  // Build a none-attestation registration for a fresh ES256 key.
  let es = js_es256_keypair().wait().split(".").collect()
  let x = @backend.base64url_decode(es[0].to_owned()).unwrap()
  let y = @backend.base64url_decode(es[1].to_owned()).unwrap()
  let credential_id = @backend.random_bytes(16)
  let rp_hash = @backend.sha256(@utf8.encode("example.com"))
  let auth_data = concat_bytes([
    rp_hash,
    Bytes::from_array([(0x45).to_byte()]),
    b"\x00\x00\x00\x00",
    Bytes::from_array(Array::makei(16, fn(_) { (0).to_byte() })[:]),
    Bytes::from_array([
      (credential_id.length() / 256).to_byte(),
      (credential_id.length() % 256).to_byte(),
    ]),
    credential_id,
    cose_es256(x, y),
  ])
  let client_data = @utf8.encode(
    "{\"type\":\"webauthn.create\",\"challenge\":\"" +
    challenge +
    "\",\"origin\":\"https://example.com\"}",
  )
  let attestation = concat_bytes([
    cbor_head(5, 3),
    cbor_text("fmt"),
    cbor_text("none"),
    cbor_text("attStmt"),
    cbor_head(5, 0),
    cbor_text("authData"),
    cbor_bytes(auth_data),
  ])
  let register_body = obj([
    ("credential_id", str(@backend.base64url_encode(credential_id))),
    ("client_data_json", str(@backend.base64url_encode(client_data))),
    ("attestation_object", str(@backend.base64url_encode(attestation))),
  ])
  let registered = router.dispatch(
    post_json_request(
      "/passkey/register",
      register_body,
      cookies=grant.set_cookies,
      headers=session_headers,
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(registered.status, 200)
  assert_eq(saved.val.length(), 1)
  // Another attestation format is rejected, unified.
  let challenge2 = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Post,
        path="/passkey/register/challenge",
        query="",
        headers=@core.Headers::new(
          concat_headers(session_headers, grant.set_cookies),
        ),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=2000L),
  )
  let challenge2 = json_string(
    @validation.json_field(@json.parse(challenge2.body_text()), "challenge"),
  ).unwrap()
  let packed_client = @utf8.encode(
    "{\"type\":\"webauthn.create\",\"challenge\":\"" +
    challenge2 +
    "\",\"origin\":\"https://example.com\"}",
  )
  let packed = concat_bytes([
    cbor_head(5, 3),
    cbor_text("fmt"),
    cbor_text("packed"),
    cbor_text("attStmt"),
    cbor_head(5, 0),
    cbor_text("authData"),
    cbor_bytes(auth_data),
  ])
  let rejected = router.dispatch(
    post_json_request(
      "/passkey/register",
      obj([
        ("credential_id", str(@backend.base64url_encode(credential_id))),
        ("client_data_json", str(@backend.base64url_encode(packed_client))),
        ("attestation_object", str(@backend.base64url_encode(packed))),
      ]),
      cookies=grant.set_cookies,
      headers=session_headers,
    ),
    @backend.dispatch_context(now_ms=3000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(rejected.status, 400)
  assert_true(rejected.body_text().contains("passkey_failed"))
  // Authentication issues a session; the challenge cannot replay.
  let auth_challenge_response = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Post,
        path="/passkey/authenticate/challenge",
        query="",
        headers=@core.Headers::new([]),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=4000L),
  )
  let auth_challenge = json_string(
    @validation.json_field(
      @json.parse(auth_challenge_response.body_text()),
      "challenge",
    ),
  ).unwrap()
  let get_client = @utf8.encode(
    "{\"type\":\"webauthn.get\",\"challenge\":\"" +
    auth_challenge +
    "\",\"origin\":\"https://example.com\"}",
  )
  let get_auth_data = concat_bytes([
    rp_hash,
    Bytes::from_array([(0x05).to_byte()]),
    b"\x00\x00\x00\x01",
  ])
  let signed = concat_bytes([get_auth_data, @backend.sha256(get_client)])
  let signature = raw_to_der(bytes_of(js_es256_sign(signed).wait()))
  let authenticate_body = obj([
    ("credential_id", str(@backend.base64url_encode(credential_id))),
    ("client_data_json", str(@backend.base64url_encode(get_client))),
    ("authenticator_data", str(@backend.base64url_encode(get_auth_data))),
    ("signature", str(@backend.base64url_encode(signature))),
  ])
  let authenticated = router.dispatch(
    post_json_request("/passkey/authenticate", authenticate_body),
    @backend.dispatch_context(now_ms=5000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(authenticated.status, 200)
  assert_true(
    set_cookie_values(authenticated).any(fn(c) {
      c.has_prefix("kamski_session=")
    }),
  )
  let replay = router.dispatch(
    post_json_request("/passkey/authenticate", authenticate_body),
    @backend.dispatch_context(now_ms=6000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(replay.status, 400)
  assert_true(replay.body_text().contains("passkey_failed"))
}

///|
fn concat_headers(
  headers : Array[(String, String)],
  cookies : Array[String],
) -> Array[(String, String)] {
  let all = headers.copy()
  let pairs = cookies.map(fn(cookie) {
    cookie.split(";").next().unwrap_or("").to_owned()
  })
  all.push(("cookie", pairs.join("; ")))
  all
}
