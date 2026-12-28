//! Auth for kamski: sessions, CSRF, login/logout and role parts,
//! password hashing, password reset/change endpoints, the mail
//! outbox relay, OAuth endpoints, and passkey ceremonies.
//!
//! Sessions are signed cookies over a `SessionStore`, with sliding
//! expiration, an absolute lifetime cap, rotation, version checks,
//! secret rotation, and `__Host-` cookie names; a deferred manager
//! or store declares its scope up front and binds the real store
//! once. The CSRF requirement checks the token against the session
//! and, by default, the request origin against the request
//! authority (fail-closed). Password hashing is PBKDF2-HMAC-SHA256
//! with a self-describing stored form.
//!
//! Endpoint builders assemble `kamski-backend` endpoints whose
//! requirements declare capabilities, so session/CSRF/role wiring
//! is checked at declaration time. Reset/change run over the
//! transactional store contracts, OAuth keeps state and PKCE in
//! the auth state store behind an HTTP client seam, and passkey
//! ceremonies verify `none` attestation plus ES256/RS256
//! assertions. Rate limiting is mandatory on every
//! credential-guarding endpoint — login, reset request and
//! confirm, password change, the OAuth callback, and the passkey
//! ceremonies — wired into the backend gate, with a recommended
//! default builder for each; declaring none is a declaration
//! error rather than a silently unlimited endpoint. Session
//! requirements expose their store scope beside the endpoint, so
//! a multi-process transport refuses a process-scope session
//! store at registration.

mod cbor;
mod cookie;
mod deferred;
mod endpoint_common;
mod login;
mod login_endpoints;
mod mail_relay;
mod oauth_authorize;
mod oauth_endpoints;
mod oauth_provider;
mod origin;
mod p256;
mod passkey;
mod passkey_authenticate;
mod passkey_ceremony;
mod passkey_cose;
mod passkey_endpoints;
mod passkey_register;
mod password;
mod password_change;
mod password_reset;
mod rate_limits;
mod requirements;
mod rsa_verify;
mod session;
mod session_config;
mod session_cookie;
mod session_read;
mod util;
mod version;

pub use cookie::SameSite;
pub use deferred::{
    DeferredCsrfRequirement, DeferredRoleRequirement, DeferredSessionManager,
    DeferredSessionRequirement, DeferredSessionStore, SessionConfigFactory,
};
pub use endpoint_common::PasswordPolicy;
pub use login::{
    complete_login, complete_login_presented, complete_logout, logout_requirements,
    safe_return_path, sign_in_path_with_next, verify_login_credentials,
};
pub use login_endpoints::{
    AuthenticateLogin, LoginAttempt, LoginConfig, LoginSuccess, LogoutConfig, LogoutSession,
    OnLogout, login_endpoint, logout_endpoint,
};
pub use mail_relay::{
    MailOutboxPolicy, MailRelay, MailRelayGuard, MailSender, OutboundMail, RelayError, RelayGuard,
    RelayReport,
};
pub use oauth_endpoints::{OAuthConfig, oauth_endpoints};
pub use oauth_provider::{
    ExtractOAuthIdentity, OAuthHttpClient, OAuthIdentity, OAuthProvider, OAuthRuntime,
    OnOAuthIdentity, RESERVED_AUTHORIZATION_PARAMS, ResolveOAuthProvider, TokenExchangeRequest,
    TokenResponse, UserinfoRequest, static_oauth_provider,
};
pub use origin::{OriginCheck, OriginRejection, check_origin, check_request_origin};
pub use p256::{P256Point, verify_es256};
pub use passkey::{
    AttestationObject, AuthenticatorData, PasskeyError, check_authenticator_data, check_challenge,
    check_cose_algorithm, check_der_ecdsa_signature, check_none_attestation,
    check_none_attestation_parts, parse_attestation_object, parse_authenticator_data,
};
pub use passkey_ceremony::{
    AllowCredentialIds, ExcludeCredentialIds, FindPasskeyCredential, OnPasskeyAuthenticated,
    PasskeyPolicy, PasskeyUser, PasskeyUserFromSession, RegisteredCredential, ResolvePasskeyPolicy,
    SavePasskeyCredential, StoredPasskeyCredential, UpdatePasskeySignCount, UserVerification,
    static_passkey_policy,
};
pub use passkey_cose::{
    AttestedCredential, COSE_ALG_ES256, COSE_ALG_RS256, ClientData, CosePublicKey,
    check_assertion_authenticator_data, decode_cose_public_key, parse_attested_credential_data,
    parse_client_data, verify_passkey_signature,
};
pub use passkey_endpoints::{PasskeyConfig, passkey_endpoints};
pub use password::{
    DEFAULT_ITERATIONS, MAX_ITERATIONS, ParsedPasswordHash, PasswordHasher, PasswordHasherConfig,
    parse_password_hash,
};
pub use password_change::{
    ChangeSession, ChangeUserId, OnPasswordChanged, PasswordChangeConfig, PasswordChanged,
    VerifyCurrentPassword, password_change_endpoint, password_change_requirements,
};
pub use password_reset::{
    AfterResetIssue, FindResetAccount, PasswordResetConfirmConfig, PasswordResetRequestConfig,
    ResetAccount, ResetMail, ResetMailCopy, ResolveSite, normalize_email,
    password_reset_confirm_endpoint, password_reset_request_endpoint, reset_confirm_body,
    static_site,
};
pub use rate_limits::{
    login_rate_limit, oauth_callback_rate_limit, passkey_rate_limit, password_change_rate_limit,
    password_reset_confirm_rate_limit, password_reset_request_rate_limit,
};
pub use requirements::{
    CsrfRequirement, RoleOrder, RoleRequirement, SessionRequirement, csrf_requirement,
    endpoint_session_store_scope, role_requirement, session_requirement,
    session_requirement_store_scope,
};
pub use rsa_verify::{RsaPublicKey, verify_rs256};
pub use session::SessionManager;
pub use session_config::{CreatedSession, MAX_PREVIOUS_SECRETS, Session, SessionConfig};
pub use util::{Clock, RandomSource};
pub use version::VersionCheck;
