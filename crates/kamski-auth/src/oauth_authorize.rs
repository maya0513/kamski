//! The OAuth authorize endpoint (spec A-19): PKCE and one-time
//! state issuance, redirecting to the provider.

use std::sync::Arc;

use kamski_backend::{Endpoint, StoreScopeDeclaration};
use kamski_core::DeclarationError;
use kamski_core::Schema;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::endpoint_common::{
    b64url_encode, object_schema, percent_encode, random_bytes, sha256_hex, string_schema,
};
use crate::login::safe_return_path;
use crate::oauth_endpoints::{
    OAuthConfig, failure_location, location_header, redirect, resolve, state_cookie,
};

pub(crate) fn authorize_endpoint(config: Arc<OAuthConfig>) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("GET")
        .path(&config.authorize_path)
        .public()
        .query(object_schema(vec![(
            "next",
            Schema::Optional(Box::new(string_schema(None, Some(2048)))),
        )]))
        .output_raw(vec!["text/html"])
        .status(302)
        .response_header(location_header())
        .store_scopes(vec![StoreScopeDeclaration::endpoint(
            "auth-state",
            config.store.scope(),
        )])
        .build(move |input, _resolved| {
            let runtime = match resolve(&config, input) {
                Ok(runtime) => runtime,
                Err(_) => {
                    return redirect(&failure_location(&config.failure_path), Vec::new());
                }
            };
            let failure = runtime
                .failure_path
                .clone()
                .unwrap_or_else(|| config.failure_path.clone());
            let state = b64url_encode(&random_bytes(&config.random, 32));
            let verifier = b64url_encode(&random_bytes(&config.random, 32));
            let challenge = b64url_encode(&Sha256::digest(verifier.as_bytes()));
            let next = input
                .query
                .get("next")
                .and_then(Value::as_str)
                .map(|next| safe_return_path(Some(next), &config.success_path));
            let stored = json!({
                "provider": runtime.provider.id,
                "codeVerifier": verifier,
                "redirectUri": runtime.redirect_uri,
                "next": next,
            });
            let key = format!("oauth:state:{}", sha256_hex(state.as_bytes()));
            if config.store.put(&key, stored, config.state_ttl_ms).is_err() {
                return redirect(&failure_location(&failure), Vec::new());
            }
            let provider = &runtime.provider;
            let mut params: Vec<(String, String)> = vec![
                ("response_type".into(), "code".into()),
                ("client_id".into(), provider.client_id.clone()),
                ("redirect_uri".into(), runtime.redirect_uri.clone()),
                ("state".into(), state.clone()),
                ("code_challenge".into(), challenge),
                ("code_challenge_method".into(), "S256".into()),
            ];
            if !provider.scopes.is_empty() {
                params.push(("scope".into(), provider.scopes.join(" ")));
            }
            params.extend(provider.extra_params.iter().cloned());
            let query = params
                .iter()
                .map(|(name, value)| format!("{}={}", percent_encode(name), percent_encode(value)))
                .collect::<Vec<_>>()
                .join("&");
            let separator = if provider.authorization_url.contains('?') {
                "&"
            } else {
                "?"
            };
            let location = format!("{}{separator}{query}", provider.authorization_url);
            let cookie = state_cookie(
                &config.state_cookie_name,
                &state,
                config.cookie_secure,
                config.state_ttl_ms.div_ceil(1000),
                &config.callback_path,
            );
            redirect(&location, vec![cookie])
        })
}
