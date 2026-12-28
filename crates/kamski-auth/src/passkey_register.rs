//! Passkey registration ceremony endpoints (spec A-20).

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, StoreScopeDeclaration};
use kamski_core::{DeclarationError, Schema};
use serde_json::{Value, json};

use crate::endpoint_common::{
    b64url_decode, b64url_encode, body_str, error_schema, internal_error, object_schema, ok_result,
    ok_schema, string_schema,
};
use crate::passkey::check_none_attestation;
use crate::passkey_ceremony::{RegisteredCredential, UserVerification};
use crate::passkey_cose::{parse_attested_credential_data, parse_client_data};
use crate::passkey_endpoints::{
    PasskeyConfig, b64_field, credential_descriptors, descriptors_schema, failed, issue_challenge,
    number_schema, resolve_policy, session_user, take_challenge, verify_body_schema,
};
use crate::requirements::{csrf_requirement, session_requirement, session_requirement_store_scope};

pub(crate) fn registration_options(
    config: Arc<PasskeyConfig>,
) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("POST")
        .path(&config.registration_options_path)
        .requires(vec![
            Box::new(session_requirement(config.manager.clone())),
            Box::new(csrf_requirement(config.manager.clone())),
        ])
        .requirement_headers(vec!["x-csrf-token"])
        .output(object_schema(vec![
            ("challenge", string_schema(None, None)),
            (
                "rp",
                object_schema(vec![
                    ("id", string_schema(None, None)),
                    ("name", string_schema(None, None)),
                ]),
            ),
            (
                "user",
                object_schema(vec![
                    ("id", string_schema(None, None)),
                    ("name", string_schema(None, None)),
                    ("displayName", string_schema(None, None)),
                ]),
            ),
            (
                "pubKeyCredParams",
                Schema::Array {
                    inner: Box::new(object_schema(vec![
                        ("type", string_schema(None, None)),
                        ("alg", number_schema()),
                    ])),
                    min_length: None,
                    max_length: None,
                },
            ),
            ("timeout", number_schema()),
            ("attestation", string_schema(None, None)),
            ("excludeCredentials", descriptors_schema()),
            (
                "authenticatorSelection",
                object_schema(vec![
                    ("userVerification", string_schema(None, None)),
                    ("residentKey", string_schema(None, None)),
                ]),
            ),
        ]))
        .error(500, error_schema())
        .rate_limits(config.rate_limits.clone())
        .store_scopes(vec![
            session_requirement_store_scope(&config.manager),
            StoreScopeDeclaration::endpoint("auth-state", config.store.scope()),
        ])
        .build(move |input, resolved| {
            let policy = match resolve_policy(&config, input) {
                Ok(policy) => policy,
                Err(result) => return *result,
            };
            let user = match session_user(&config, resolved) {
                Ok(user) => user,
                Err(result) => return *result,
            };
            let exclude = match &config.exclude_credential_ids {
                Some(exclude) => match exclude(&user) {
                    Ok(ids) => ids,
                    Err(_) => return internal_error(),
                },
                None => Vec::new(),
            };
            let challenge = match issue_challenge(&config, &policy, "registration", Some(&user)) {
                Ok(challenge) => challenge,
                Err(result) => return *result,
            };
            HandlerResult::value(json!({
                "challenge": challenge,
                "rp": { "id": policy.rp_id, "name": policy.rp_name },
                "user": {
                    "id": b64url_encode(&user.id),
                    "name": user.name,
                    "displayName": user.display_name,
                },
                "pubKeyCredParams": [
                    { "type": "public-key", "alg": -7 },
                    { "type": "public-key", "alg": -257 },
                ],
                "timeout": policy.timeout_ms,
                "attestation": "none",
                "excludeCredentials": credential_descriptors(&exclude),
                "authenticatorSelection": {
                    "userVerification": policy.user_verification.as_str(),
                    "residentKey": "preferred",
                },
            }))
        })
}

pub(crate) fn registration_verify(
    config: Arc<PasskeyConfig>,
) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("POST")
        .path(&config.registration_verify_path)
        .requires(vec![
            Box::new(session_requirement(config.manager.clone())),
            Box::new(csrf_requirement(config.manager.clone())),
        ])
        .requirement_headers(vec!["x-csrf-token"])
        .body(verify_body_schema(vec![
            ("clientDataJSON", b64_field()),
            ("attestationObject", b64_field()),
            (
                "transports",
                Schema::Optional(Box::new(Schema::Array {
                    inner: Box::new(string_schema(None, Some(64))),
                    min_length: None,
                    max_length: Some(16),
                })),
            ),
        ]))
        .output(ok_schema())
        .errors(vec![(400, error_schema()), (500, error_schema())])
        .rate_limits(config.rate_limits.clone())
        .store_scopes(vec![
            session_requirement_store_scope(&config.manager),
            StoreScopeDeclaration::endpoint("auth-state", config.store.scope()),
        ])
        .build(move |input, resolved| {
            let policy = match resolve_policy(&config, input) {
                Ok(policy) => policy,
                Err(result) => return *result,
            };
            let user = match session_user(&config, resolved) {
                Ok(user) => user,
                Err(result) => return *result,
            };
            if body_str(&input.body, "type") != Some("public-key") {
                return failed();
            }
            let response = input.body.get("response").cloned().unwrap_or(Value::Null);
            let Some(client_data) = body_str(&response, "clientDataJSON").and_then(b64url_decode)
            else {
                return failed();
            };
            let (stored, issued) = match take_challenge(&config, &client_data, "registration") {
                Ok(taken) => taken,
                Err(result) => return *result,
            };
            // The challenge was issued to this user; another
            // session cannot spend it.
            let bound_user = stored
                .get("userId")
                .and_then(Value::as_str)
                .and_then(b64url_decode);
            if bound_user.as_deref() != Some(user.id.as_slice()) {
                return failed();
            }
            if parse_client_data(&client_data, "webauthn.create", &issued, &policy.origins).is_err()
            {
                return failed();
            }
            let Some(attestation) =
                body_str(&response, "attestationObject").and_then(b64url_decode)
            else {
                return failed();
            };
            // `none` attestation only; other formats are rejected,
            // never trusted unverified (A-20).
            let auth_data = match check_none_attestation(&attestation) {
                Ok(auth_data) => auth_data,
                Err(_) => return failed(),
            };
            let attested = match parse_attested_credential_data(
                &auth_data,
                &policy.rp_id,
                policy.user_verification == UserVerification::Required,
            ) {
                Ok(attested) => attested,
                Err(_) => return failed(),
            };
            let presented_id = body_str(&input.body, "id").and_then(b64url_decode);
            if presented_id.as_deref() != Some(attested.credential_id.as_slice()) {
                return failed();
            }
            let transports = response
                .get("transports")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let credential = RegisteredCredential {
                credential_id: attested.credential_id,
                public_key_cose: attested.public_key_cose,
                algorithm: attested.public_key.algorithm(),
                sign_count: attested.sign_count,
                transports,
            };
            match (config.save_credential)(&user, &credential) {
                Ok(()) => ok_result(),
                Err(_) => internal_error(),
            }
        })
}
