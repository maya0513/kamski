use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use kamski_auth::{
    DEFAULT_ITERATIONS, MAX_ITERATIONS, PasswordHasher, PasswordHasherConfig, parse_password_hash,
};

fn hasher(iterations: u32) -> PasswordHasher {
    PasswordHasher::new(PasswordHasherConfig {
        iterations,
        ..PasswordHasherConfig::default()
    })
    .unwrap()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[test]
fn rfc7914_vectors() {
    // PBKDF2-HMAC-SHA256, P="password", S="salt", dkLen=32.
    for (iterations, expected) in [
        (
            1,
            "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b",
        ),
        (
            2,
            "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43",
        ),
        (
            4096,
            "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a",
        ),
    ] {
        let stored = hasher(iterations).hash_with_salt("password", b"salt");
        let parsed = parse_password_hash(&stored).unwrap();
        assert_eq!(parsed.iterations, iterations);
        assert_eq!(parsed.salt, b"salt");
        assert_eq!(hex(&parsed.hash), expected, "iterations={iterations}");
    }
}

#[test]
fn hash_verify_round_trip_with_fresh_salts() {
    let hasher = hasher(1000);
    let first = hasher.hash("correct horse battery staple");
    let second = hasher.hash("correct horse battery staple");
    assert_ne!(first, second, "each hash gets a fresh salt");
    assert!(first.starts_with("pbkdf2-sha256$1000$"));
    assert!(hasher.verify("correct horse battery staple", &first));
    assert!(!hasher.verify("wrong", &first));
    assert!(!hasher.needs_rehash(&first));
}

#[test]
fn old_parameters_verify_and_stronger_values_are_kept() {
    let stored = hasher(1000).hash("password");
    // A declaration raised to the default still verifies the old
    // value, and reports it as needing a rehash.
    let current = PasswordHasher::with_defaults();
    assert_eq!(current.iterations(), DEFAULT_ITERATIONS);
    assert_eq!(DEFAULT_ITERATIONS, 600_000);
    assert!(current.verify("password", &stored));
    assert!(current.needs_rehash(&stored));

    // A stored value stronger than the declaration is kept.
    let stronger = hasher(2000).hash_with_salt("password", &[7u8; 32]);
    assert!(!hasher(1000).needs_rehash(&stronger));
    assert!(hasher(1000).verify("password", &stronger));

    // Shorter salt or hash than declared needs a rehash even at the
    // declared iteration count.
    let short_salt = hasher(1000).hash_with_salt("password", b"12345678");
    assert!(hasher(1000).needs_rehash(&short_salt));
    let short_hash = PasswordHasher::new(PasswordHasherConfig {
        iterations: 1000,
        hash_bytes: 32,
        ..PasswordHasherConfig::default()
    })
    .unwrap()
    .hash("password");
    let wider = PasswordHasher::new(PasswordHasherConfig {
        iterations: 1000,
        hash_bytes: 64,
        ..PasswordHasherConfig::default()
    })
    .unwrap();
    assert!(wider.needs_rehash(&short_hash));
}

#[test]
fn malformed_stored_values_verify_false_and_need_rehash() {
    let hasher = hasher(1000);
    let valid = hasher.hash("password");
    let parsed = parse_password_hash(&valid).unwrap();
    let salt = STANDARD.encode(&parsed.salt);
    let hash = STANDARD.encode(&parsed.hash);
    // Standard base64 with padding is accepted on read.
    let standard_form = format!("pbkdf2-sha256$1000${salt}${hash}");
    assert!(hasher.verify("password", &standard_form));

    for stored in [
        "",
        "password",
        "pbkdf2-sha256",
        "pbkdf2-sha256$1000$onlysalt",
        "argon2id$1000$c2FsdA$aGFzaA",
        "pbkdf2-sha256$0$c2FsdA$aGFzaA",
        "pbkdf2-sha256$-1$c2FsdA$aGFzaA",
        "pbkdf2-sha256$abc$c2FsdA$aGFzaA",
        &format!("pbkdf2-sha256${}$c2FsdA$aGFzaA", MAX_ITERATIONS + 1),
        "pbkdf2-sha256$1000$!!!not-base64!!!$aGFzaA",
        "pbkdf2-sha256$1000$c2FsdA$!!!",
        // Salt and hash below the acceptance window.
        "pbkdf2-sha256$1000$YWI$aGFzaA",
        &format!("{valid}$extra"),
    ] {
        assert!(!hasher.verify("password", stored), "{stored:?}");
        assert!(hasher.needs_rehash(stored), "{stored:?}");
        assert!(parse_password_hash(stored).is_none(), "{stored:?}");
    }
}

#[test]
fn declaration_ranges_are_enforced() {
    for config in [
        PasswordHasherConfig {
            iterations: 0,
            ..PasswordHasherConfig::default()
        },
        PasswordHasherConfig {
            iterations: MAX_ITERATIONS + 1,
            ..PasswordHasherConfig::default()
        },
        PasswordHasherConfig {
            salt_bytes: 15,
            ..PasswordHasherConfig::default()
        },
        PasswordHasherConfig {
            salt_bytes: 65,
            ..PasswordHasherConfig::default()
        },
        PasswordHasherConfig {
            hash_bytes: 31,
            ..PasswordHasherConfig::default()
        },
        PasswordHasherConfig {
            hash_bytes: 65,
            ..PasswordHasherConfig::default()
        },
    ] {
        assert!(PasswordHasher::new(config).is_err());
    }
}

#[test]
fn verify_dummy_always_fails() {
    assert!(!hasher(1000).verify_dummy("password"));
    assert!(!hasher(1000).verify_dummy(""));
}
