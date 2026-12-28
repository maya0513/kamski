//! Passkey authentication ceremony endpoints (spec A-20).

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, StoreScopeDeclaration};
use kamski_core::{DeclarationError, Schema};
use serde_json::{Value, json};

use crate::endpoint_common::{
    b64url_decode, body_str, cookie_header_schema, error_schema, internal_error, object_schema,
    ok_schema, string_schema,
};
use crate::passkey_ceremony::UserVerification;
use crate::passkey_cose::{
    check_assertion_authenticator_data, decode_cose_public_key, parse_client_data,
    verify_passkey_signature,
};
use crate::passkey_endpoints::{
    PasskeyConfig, b64_field, credential_descriptors, descriptors_schema, failed, issue_challenge,
    number_schema, resolve_policy, take_challenge, verify_body_schema,
};
use crate::requirements::endpoint_session_store_scope;

pub(crate) fn authentication_options(
    config: Arc<PasskeyConfig>,
) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("POST")
        .path(&config.authentication_options_path)
        .public()
        .body(object_schema(vec![(
            "username",
            Schema::Optional(Box::new(string_schema(None, Some(320)))),
        )]))
        .output(object_schema(vec![
            ("challenge", string_schema(None, None)),
            ("rpId", string_schema(None, None)),
            ("timeout", number_schema()),
            ("userVerification", string_schema(None, None)),
            ("allowCredentials", descriptors_schema()),
        ]))
        .error(500, error_schema())
        .rate_limits(config.rate_limits.clone())
        .store_scopes(vec![StoreScopeDeclaration::endpoint(
            "auth-state",
            config.store.scope(),
        )])
        .build(move |input, _resolved| {
            let policy = match resolve_policy(&config, input) {
                Ok(policy) => policy,
                Err(result) => return *result,
            };
            let allow = match &config.allow_credential_ids {
                Some(allow) => match allow(input) {
                    Ok(ids) => ids,
                    Err(_) => return internal_error(),
                },
                None => Vec::new(),
            };
            let challenge = match issue_challenge(&config, &policy, "authentication", None) {
                Ok(challenge) => challenge,
                Err(result) => return *result,
            };
            HandlerResult::value(json!({
                "challenge": challenge,
                "rpId": policy.rp_id,
                "timeout": policy.timeout_ms,
                "userVerification": policy.user_verification.as_str(),
                "allowCredentials": credential_descriptors(&allow),
            }))
        })
}

pub(crate) fn authentication_verify(
    config: Arc<PasskeyConfig>,
) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("POST")
        .path(&config.authentication_verify_path)
        .public()
        .headers(cookie_header_schema())
        .body(verify_body_schema(vec![
            ("clientDataJSON", b64_field()),
            ("authenticatorData", b64_field()),
            ("signature", b64_field()),
            (
                "userHandle",
                Schema::Optional(Box::new(string_schema(None, Some(2048)))),
            ),
        ]))
        .output(ok_schema())
        .errors(vec![(400, error_schema()), (500, error_schema())])
        .rate_limits(config.rate_limits.clone())
        .store_scopes(vec![
            endpoint_session_store_scope(&config.manager),
            StoreScopeDeclaration::endpoint("auth-state", config.store.scope()),
        ])
        .build(move |input, _resolved| {
            let policy = match resolve_policy(&config, input) {
                Ok(policy) => policy,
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
            let (_stored, issued) = match take_challenge(&config, &client_data, "authentication") {
                Ok(taken) => taken,
                Err(result) => return *result,
            };
            if parse_client_data(&client_data, "webauthn.get", &issued, &policy.origins).is_err() {
                return failed();
            }
            let Some(credential_id) = body_str(&input.body, "id").and_then(b64url_decode) else {
                return failed();
            };
            let stored_credential = match (config.find_credential)(&credential_id) {
                Ok(Some(credential)) => credential,
                Ok(None) => return failed(),
                Err(_) => return internal_error(),
            };
            if let Some(handle) = body_str(&response, "userHandle").and_then(b64url_decode)
                && let Some(expected) = &stored_credential.user_handle
                && handle != *expected
            {
                return failed();
            }
            let public_key = match decode_cose_public_key(&stored_credential.public_key_cose) {
                Ok(key) => key,
                Err(_) => return failed(),
            };
            let Some(auth_data) = body_str(&response, "authenticatorData").and_then(b64url_decode)
            else {
                return failed();
            };
            let sign_count = match check_assertion_authenticator_data(
                &auth_data,
                &policy.rp_id,
                policy.user_verification == UserVerification::Required,
            ) {
                Ok(sign_count) => sign_count,
                Err(_) => return failed(),
            };
            // A sign count that does not advance (when the
            // authenticator maintains one) means a cloned
            // credential; fail closed.
            if stored_credential.sign_count > 0
                && sign_count > 0
                && sign_count <= stored_credential.sign_count
            {
                return failed();
            }
            let Some(signature) = body_str(&response, "signature").and_then(b64url_decode) else {
                return failed();
            };
            if verify_passkey_signature(&public_key, &auth_data, &client_data, &signature).is_err()
            {
                return failed();
            }
            if (config.update_sign_count)(&credential_id, sign_count).is_err() {
                return internal_error();
            }
            let session_data =
                match (config.on_authenticated)(&stored_credential.user_id, &credential_id) {
                    Ok(Some(data)) => data,
                    Ok(None) => return failed(),
                    Err(_) => return internal_error(),
                };
            // Destroy any session the browser already carried
            // before issuing the authenticated one, so a pre-login
            // id never survives authentication (fixation defense).
            let cookie = input.headers.get("cookie").and_then(Value::as_str);
            if config.manager.destroy_presented_session(cookie).is_err() {
                return internal_error();
            }
            match config.manager.create_session(session_data) {
                Ok(created) => HandlerResult::with_cookies(
                    json!({ "ok": true }),
                    vec![created.set_cookie, created.csrf_set_cookie],
                ),
                Err(_) => internal_error(),
            }
        })
}
