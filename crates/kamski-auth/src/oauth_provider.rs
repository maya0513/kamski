//! OAuth provider declaration and the HTTP client seam (spec
//! A-19). The framework owns state, PKCE, and fail-closed callback
//! handling; the provider declaration and the identity policy are
//! the app's, injected as callbacks. Talking to a real provider is
//! behind `OAuthHttpClient`, so tests run against a mock and the
//! transport (TLS, timeouts) stays outside the core.

use kamski_backend::Input;
use kamski_core::DeclarationError;
use serde_json::Value;

/// Extra authorization parameters the framework itself sets; a
/// provider declaration naming one is rejected rather than letting
/// two values compete (A-19).
pub const RESERVED_AUTHORIZATION_PARAMS: &[&str] = &[
    "response_type",
    "client_id",
    "redirect_uri",
    "state",
    "scope",
    "code_challenge",
    "code_challenge_method",
];

/// One OAuth provider as declared by the app.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OAuthProvider {
    /// Stable provider id, bound into the stored state so a callback
    /// for one provider cannot complete another's flow.
    pub id: String,
    pub authorization_url: String,
    pub token_url: String,
    /// When declared, the access token is presented here and the
    /// JSON answer handed to the identity callback.
    pub userinfo_url: Option<String>,
    pub client_id: String,
    /// Sent to the token endpoint when declared. Keep it out of
    /// source; resolve it from the environment at declaration time.
    pub client_secret: Option<String>,
    pub scopes: Vec<String>,
    /// Provider-specific authorization parameters (for example
    /// `access_type=offline`), minus the reserved names.
    pub extra_params: Vec<(String, String)>,
}

impl OAuthProvider {
    pub fn new(
        id: impl Into<String>,
        authorization_url: impl Into<String>,
        token_url: impl Into<String>,
        client_id: impl Into<String>,
    ) -> OAuthProvider {
        OAuthProvider {
            id: id.into(),
            authorization_url: authorization_url.into(),
            token_url: token_url.into(),
            userinfo_url: None,
            client_id: client_id.into(),
            client_secret: None,
            scopes: Vec::new(),
            extra_params: Vec::new(),
        }
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        let label = format!("oauth provider {:?}", self.id);
        if self.id.is_empty() || self.id.chars().any(char::is_control) {
            return Err(DeclarationError(format!(
                "oauth provider id {:?} is empty or contains control \
                 characters; declare a stable id such as \"google\"",
                self.id
            )));
        }
        check_provider_url(&label, "authorization_url", &self.authorization_url)?;
        check_provider_url(&label, "token_url", &self.token_url)?;
        if let Some(userinfo_url) = &self.userinfo_url {
            check_provider_url(&label, "userinfo_url", userinfo_url)?;
        }
        if self.client_id.is_empty() {
            return Err(DeclarationError(format!(
                "{label} declares an empty client_id; declare the client id \
                 the provider issued"
            )));
        }
        for scope in &self.scopes {
            if scope.is_empty() || scope.chars().any(|c| c.is_control() || c == ' ') {
                return Err(DeclarationError(format!(
                    "{label} scope {scope:?} is empty or contains spaces; \
                     declare one scope per entry"
                )));
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        for (name, value) in &self.extra_params {
            if RESERVED_AUTHORIZATION_PARAMS.contains(&name.as_str()) {
                return Err(DeclarationError(format!(
                    "{label} extra parameter {name:?} is set by the framework; \
                     remove it from extra_params so the authorization request \
                     carries one value"
                )));
            }
            if name.is_empty()
                || name
                    .chars()
                    .any(|c| c.is_control() || matches!(c, '&' | '=' | '?' | '#'))
                || value.chars().any(char::is_control)
            {
                return Err(DeclarationError(format!(
                    "{label} extra parameter {name:?} is not a plain query \
                     name/value pair; declare provider parameters without \
                     separators or control characters"
                )));
            }
            if seen.contains(&name.as_str()) {
                return Err(DeclarationError(format!(
                    "{label} extra parameter {name:?} is declared twice; \
                     declare each provider parameter once"
                )));
            }
            seen.push(name);
        }
        Ok(())
    }
}

/// Provider URLs must be https (http only for loopback development
/// providers), without userinfo or fragment: an authorization URL
/// the browser is sent to must not smuggle credentials or a
/// fragment past the framework's own parameters.
fn check_provider_url(label: &str, field: &str, url: &str) -> Result<(), DeclarationError> {
    let fail = |cause: &str| {
        DeclarationError(format!(
            "{label} {field} {url:?} {cause}; declare an https URL such as \
             \"https://provider.example/oauth/authorize\""
        ))
    };
    let Some((scheme, rest)) = url.split_once("://") else {
        return Err(fail("has no scheme"));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority
        .rsplit_once(':')
        .map(|(host, _)| host)
        .unwrap_or(authority);
    let loopback = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    if scheme != "https" && !(scheme == "http" && loopback) {
        return Err(fail("is not https"));
    }
    if authority.is_empty() || authority.contains('@') {
        return Err(fail("has no plain host authority"));
    }
    if url.contains('#') || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err(fail("contains a fragment or whitespace"));
    }
    Ok(())
}

/// Validate a redirect URI the same way, plus no query/fragment:
/// the provider returns `code` and `state` as its query.
pub(crate) fn check_redirect_uri(uri: &str) -> Result<(), DeclarationError> {
    check_provider_url("oauth", "redirect_uri", uri)?;
    if uri.contains('?') {
        return Err(DeclarationError(format!(
            "oauth redirect_uri {uri:?} carries a query string; declare the \
             bare callback URL so the provider's code and state are its query"
        )));
    }
    Ok(())
}

/// What one request resolved the provider declaration to: the
/// provider, the redirect URI registered for this deployment, and
/// optional path overrides. Resolved per request through the app
/// callback (the ctx-derived provider/redirect URI of A-19) and
/// validated before use; an invalid resolution fails closed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OAuthRuntime {
    pub provider: OAuthProvider,
    pub redirect_uri: String,
    pub success_path: Option<String>,
    pub failure_path: Option<String>,
}

impl OAuthRuntime {
    pub fn new(provider: OAuthProvider, redirect_uri: impl Into<String>) -> OAuthRuntime {
        OAuthRuntime {
            provider,
            redirect_uri: redirect_uri.into(),
            success_path: None,
            failure_path: None,
        }
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        self.provider.validate()?;
        check_redirect_uri(&self.redirect_uri)
    }
}

/// Resolve the provider for one request. `Err` fails closed.
pub type ResolveOAuthProvider =
    std::sync::Arc<dyn Fn(&Input) -> Result<OAuthRuntime, String> + Send + Sync>;

/// A provider resolver that always answers the same declaration.
pub fn static_oauth_provider(runtime: OAuthRuntime) -> ResolveOAuthProvider {
    std::sync::Arc::new(move |_| Ok(runtime.clone()))
}

/// The token exchange the framework asks the HTTP seam to perform.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenExchangeRequest {
    pub token_url: String,
    pub code: String,
    pub code_verifier: String,
    pub redirect_uri: String,
    pub client_id: String,
    pub client_secret: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenResponse {
    pub access_token: String,
    pub token_type: String,
    pub expires_in_seconds: Option<u64>,
    pub scope: Option<String>,
    /// Carried for the identity callback; the framework does not
    /// verify ID tokens — identity comes from userinfo or the
    /// app's own verification in its callback.
    pub id_token: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UserinfoRequest {
    pub userinfo_url: String,
    pub access_token: String,
}

/// The HTTP seam to the provider. Implementations own TLS,
/// timeouts, and form encoding; errors fail the callback closed.
pub trait OAuthHttpClient: Send + Sync {
    fn exchange_code(&self, request: &TokenExchangeRequest) -> Result<TokenResponse, String>;
    fn fetch_userinfo(&self, request: &UserinfoRequest) -> Result<Value, String>;
}

/// The identity the app extracted from the token/userinfo answer.
/// Matching it to an account (including email matching) is the
/// app's policy, in the `on_identity` callback.
#[derive(Clone, Debug, PartialEq)]
pub struct OAuthIdentity {
    pub subject: String,
    pub email: Option<String>,
    pub email_verified: Option<bool>,
    /// The raw userinfo document, when one was fetched.
    pub raw: Option<Value>,
}

/// Extract the identity from the token response and userinfo
/// document (`None` when no userinfo URL is declared).
pub type ExtractOAuthIdentity = std::sync::Arc<
    dyn Fn(&TokenResponse, Option<&Value>) -> Result<OAuthIdentity, String> + Send + Sync,
>;
/// Decide the session for an identity: session data to sign in
/// with, or `None` to refuse (unknown account, email mismatch).
pub type OnOAuthIdentity =
    std::sync::Arc<dyn Fn(&OAuthIdentity) -> Result<Option<Value>, String> + Send + Sync>;
