//! Registration -> authentication ceremony over RS256 with the
//! OpenSSL-generated key whose public half the crypto vectors pin.

use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use kamski_auth::{
    OriginCheck, PasskeyConfig, PasskeyPolicy, PasskeyUser, RegisteredCredential, SessionConfig,
    SessionManager, StoredPasskeyCredential, passkey_endpoints, static_passkey_policy,
};
use kamski_backend::Router;
use kamski_core::{Method, Request, Response};
use kamski_stores::{MemoryAuthStateStore, MemorySessionStore, Scope};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const RSA_MODULUS: &str = "9475c50450af081044ba8f93e9646c1a844c27b65bb71d046fe90da697a45584892b913cefd6c9c5ed764f0cb63e168b48cf77ba660c41229731e9f4b1ab258496029ae11ddf12ccd20fdcc00dd36578d2378a228243869e6af4a5a7ec2cacc6b6e98c8f3c3032381499edd2d47bea954c8fb6a98d6628d0664e65d784f5ea8173b862209e2311907db1efccd561cbb0578ce47372bbc53adecabf7a3af84d3ba9d79bf5975bdfc919a75ac63386ddfd28be38f47ee31ec3154279b9a9856fc692a0e423705a17d1e05c808d376e43257a062b44ae4ec7b4e8adedf4d8776c02d7551530adc2f3bebc1f44364978b7bc39df2fdf47f6fbdb9ed654d2414d0b45";
// Assertion signature precomputed with OpenSSL over the fixed
// ceremony below (deterministic challenge 0x42 * 32, sign count 2),
// so the test needs no private-key operation.
const ASSERTION_SIGNATURE: &str = "1c3b318ed936c425fec412d55ba198c4ebbd0aad430f02e4da3374329612cdb8e7ea742a8eda70be99da314066c81b5ee640f630fadb5c57cbe8375c58ff119480eeb4f8021c514217fdcf7a6f9482fedae4e4389eb4d44af9020c43bcddbe5a669b515066afe4a0705af5bf643bb936674a7840c931f329474abcc726f00f0c54c9c4daf3c68ce6b784b0aee6256dd3406f030a1565ad0b9f25bfe39a2db688f42db65d56538f58d1cfc04d279c35e6df5c0e0e137d153dd77afdb94b9a67ce87648aa9a991c8b53024885e27187ad527e3e531a0659bea9e84ff5f58b2972fccc603493b284eb196ae97355344f6729a1bfc703b4198bb266f2c0ef982f78b";

/// A permissive declared limit: these tests exercise endpoint
/// logic, and the mandatory declaration must not throttle them.
fn rate_limits() -> Vec<kamski_backend::RateLimit> {
    vec![kamski_backend::RateLimit::new(
        1000,
        3600,
        Arc::new(kamski_stores::MemoryRateLimitStore::new()),
    )]
}

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

fn cbor_head(major: u8, argument: u64) -> Vec<u8> {
    let major = major << 5;
    if argument < 24 {
        vec![major | argument as u8]
    } else if argument < 256 {
        vec![major | 24, argument as u8]
    } else {
        let mut out = vec![major | 25];
        out.extend_from_slice(&(argument as u16).to_be_bytes());
        out
    }
}

fn cbor_int(value: i64) -> Vec<u8> {
    if value >= 0 {
        cbor_head(0, value as u64)
    } else {
        cbor_head(1, (-1 - value) as u64)
    }
}

fn cbor_bytes(bytes: &[u8]) -> Vec<u8> {
    let mut out = cbor_head(2, bytes.len() as u64);
    out.extend_from_slice(bytes);
    out
}

fn cbor_text(text: &str) -> Vec<u8> {
    let mut out = cbor_head(3, text.len() as u64);
    out.extend_from_slice(text.as_bytes());
    out
}

fn cose_rsa() -> Vec<u8> {
    let mut out = vec![0xa4];
    for (label, value) in [
        (1, cbor_int(3)),
        (3, cbor_int(-257)),
        (-1, cbor_bytes(&hex(RSA_MODULUS))),
        (-2, cbor_bytes(&[0x01, 0x00, 0x01])),
    ] {
        out.extend(cbor_int(label));
        out.extend(value);
    }
    out
}

const CREDENTIAL_ID: &[u8] = b"credential-1";

fn auth_data(flags: u8, sign_count: u32, attested: bool) -> Vec<u8> {
    let mut out = Sha256::digest(b"example.com").to_vec();
    out.push(flags);
    out.extend_from_slice(&sign_count.to_be_bytes());
    if attested {
        out.extend_from_slice(&[0u8; 16]); // AAGUID
        out.extend_from_slice(&(CREDENTIAL_ID.len() as u16).to_be_bytes());
        out.extend_from_slice(CREDENTIAL_ID);
        out.extend(cose_rsa());
    }
    out
}

fn attestation_object(fmt: &str, auth_data: &[u8]) -> Vec<u8> {
    let mut out = vec![0xa3];
    out.extend(cbor_text("fmt"));
    out.extend(cbor_text(fmt));
    out.extend(cbor_text("attStmt"));
    out.push(0xa0);
    out.extend(cbor_text("authData"));
    out.extend(cbor_bytes(auth_data));
    out
}

fn client_data(ceremony: &str, challenge_b64: &str) -> Vec<u8> {
    json!({
        "type": ceremony,
        "challenge": challenge_b64,
        "origin": "https://example.com",
        "crossOrigin": false,
    })
    .to_string()
    .into_bytes()
}

struct Fixture {
    router: Router,
    manager: Arc<SessionManager>,
    saved: Arc<Mutex<Option<RegisteredCredential>>>,
    sign_counts: Arc<Mutex<Vec<u32>>>,
}

fn fixture() -> Fixture {
    let mut session_config = SessionConfig::new(vec![7u8; 32], Arc::new(MemorySessionStore::new()));
    session_config.secure = false;
    session_config.origin_check = OriginCheck::Disabled;
    let manager = Arc::new(SessionManager::new(session_config).unwrap());
    let saved: Arc<Mutex<Option<RegisteredCredential>>> = Arc::new(Mutex::new(None));
    let sign_counts: Arc<Mutex<Vec<u32>>> = Arc::new(Mutex::new(Vec::new()));
    let saved_in = saved.clone();
    let saved_lookup = saved.clone();
    let counts_in = sign_counts.clone();
    let policy = PasskeyPolicy::new("example.com", vec!["https://example.com".to_string()]);
    let config = PasskeyConfig::new(
        manager.clone(),
        Arc::new(MemoryAuthStateStore::new()),
        Scope::Process,
        static_passkey_policy(policy),
        Arc::new(|data| {
            data.get("userId")
                .and_then(Value::as_str)
                .map(|id| PasskeyUser {
                    id: id.as_bytes().to_vec(),
                    name: "maya@example.com".to_string(),
                    display_name: "Maya".to_string(),
                })
        }),
        Arc::new(move |_user, credential| {
            *saved_in.lock().unwrap() = Some(credential.clone());
            Ok(())
        }),
        Arc::new(move |credential_id| {
            let saved = saved_lookup.lock().unwrap();
            Ok(saved.as_ref().and_then(|credential| {
                (credential.credential_id == credential_id).then(|| StoredPasskeyCredential {
                    user_id: "user-1".to_string(),
                    user_handle: Some(b"user-1".to_vec()),
                    public_key_cose: credential.public_key_cose.clone(),
                    sign_count: credential.sign_count,
                })
            }))
        }),
        Arc::new(move |_id, count| {
            counts_in.lock().unwrap().push(count);
            Ok(())
        }),
        Arc::new(|user_id, _credential| Ok(Some(json!({ "userId": user_id })))),
    );
    let mut config = config;
    config.random = Some(Arc::new(|buffer: &mut [u8]| buffer.fill(0x42)));
    config.rate_limits = rate_limits();
    let (reg_options, reg_verify, auth_options, auth_verify) = passkey_endpoints(config).unwrap();
    let mut router = Router::new();
    for endpoint in [reg_options, reg_verify, auth_options, auth_verify] {
        router.register(endpoint).unwrap();
    }
    Fixture {
        router,
        manager,
        saved,
        sign_counts,
    }
}

fn post(path: &str, body: Value, headers: Vec<(String, String)>) -> Request {
    let mut all = vec![("content-type".to_string(), "application/json".to_string())];
    all.extend(headers);
    Request::new(
        Method::Post,
        path,
        "",
        all,
        serde_json::to_vec(&body).unwrap(),
    )
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn session_headers(fixture: &Fixture) -> Vec<(String, String)> {
    let created = fixture
        .manager
        .create_session(json!({ "userId": "user-1" }))
        .unwrap();
    vec![
        (
            "cookie".to_string(),
            created.set_cookie.split(';').next().unwrap().to_string(),
        ),
        (
            "x-csrf-token".to_string(),
            fixture.manager.csrf_token(&created.session.id),
        ),
    ]
}

#[test]
fn registration_then_authentication_ceremony() {
    let fixture = fixture();
    let headers = session_headers(&fixture);

    let response = fixture.router.dispatch(&post(
        "/api/passkey/register/options",
        json!({}),
        headers.clone(),
    ));
    assert_eq!(
        response.status,
        200,
        "{}",
        String::from_utf8_lossy(&response.body)
    );
    let options = body_json(&response);
    assert_eq!(options["rp"]["id"], "example.com");
    assert_eq!(options["attestation"], "none");
    let challenge = options["challenge"].as_str().unwrap().to_string();

    let register_body = |fmt: &str, challenge: &str| {
        json!({
            "id": b64(CREDENTIAL_ID),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(&client_data("webauthn.create", challenge)),
                "attestationObject": b64(&attestation_object(fmt, &auth_data(0x45, 1, true))),
                "transports": ["internal"],
            },
        })
    };
    // Packed attestation is rejected, and the challenge is spent.
    let response = fixture.router.dispatch(&post(
        "/api/passkey/register/verify",
        register_body("packed", &challenge),
        headers.clone(),
    ));
    assert_eq!(response.status, 400);
    assert_eq!(body_json(&response), json!({ "error": "passkey_failed" }));
    let response = fixture.router.dispatch(&post(
        "/api/passkey/register/verify",
        register_body("none", &challenge),
        headers.clone(),
    ));
    assert_eq!(response.status, 400, "challenge cannot be replayed");

    // Fresh options, then a clean registration.
    let response = fixture.router.dispatch(&post(
        "/api/passkey/register/options",
        json!({}),
        headers.clone(),
    ));
    let challenge = body_json(&response)["challenge"]
        .as_str()
        .unwrap()
        .to_string();
    let response = fixture.router.dispatch(&post(
        "/api/passkey/register/verify",
        register_body("none", &challenge),
        headers,
    ));
    assert_eq!(
        response.status,
        200,
        "{}",
        String::from_utf8_lossy(&response.body)
    );
    let saved = fixture.saved.lock().unwrap().clone().unwrap();
    assert_eq!(saved.credential_id, CREDENTIAL_ID);
    assert_eq!(saved.algorithm, -257);

    // Authentication.
    let response = fixture.router.dispatch(&post(
        "/api/passkey/authenticate/options",
        json!({}),
        Vec::new(),
    ));
    assert_eq!(response.status, 200);
    let challenge = body_json(&response)["challenge"]
        .as_str()
        .unwrap()
        .to_string();
    let data = auth_data(0x05, 2, false);
    let client = client_data("webauthn.get", &challenge);
    let signature = hex(ASSERTION_SIGNATURE);
    // A session fixed before authentication must not survive it.
    let old = fixture
        .manager
        .create_session(json!({ "userId": "attacker-fixed" }))
        .unwrap();
    let old_cookie = old.set_cookie.split(';').next().unwrap().to_string();
    let response = fixture.router.dispatch(&post(
        "/api/passkey/authenticate/verify",
        json!({
            "id": b64(CREDENTIAL_ID),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(&client),
                "authenticatorData": b64(&data),
                "signature": b64(&signature),
                "userHandle": b64(b"user-1"),
            },
        }),
        vec![("cookie".to_string(), old_cookie.clone())],
    ));
    assert_eq!(
        response.status,
        200,
        "{}",
        String::from_utf8_lossy(&response.body)
    );
    let read_old = fixture
        .manager
        .read_session(&Request::new(
            Method::Get,
            "/",
            "",
            vec![("cookie".to_string(), old_cookie)],
            Vec::new(),
        ))
        .unwrap();
    assert!(read_old.is_none(), "the presented session is destroyed");
    assert!(
        response
            .headers
            .iter()
            .any(|(_, value)| value.starts_with("kamski_session=")),
        "session issued"
    );
    assert_eq!(*fixture.sign_counts.lock().unwrap(), vec![2]);
}

#[test]
fn invalid_policy_refuses_before_options() {
    let policy = PasskeyPolicy::new("example.com", vec!["https://other.example".to_string()]);
    assert!(policy.validate().is_err());
    let policy = PasskeyPolicy::new("https://example.com", vec!["https://example.com".into()]);
    assert!(policy.validate().is_err());
}
