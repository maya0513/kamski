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
//! assertions. Rate limiting is a declaration slot on these
//! endpoints until the backend gate lands; naming a limit today is
//! a declaration error rather than a silently inert declaration.

mod cbor;
mod cookie;
mod deferred;
mod endpoint_common;
mod login;
mod mail_relay;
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
pub use endpoint_common::{PasswordPolicy, RateLimitDeclaration};
pub use login::{
    complete_login, complete_logout, logout_requirements, safe_return_path, sign_in_path_with_next,
    verify_login_credentials,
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
pub use requirements::{
    CsrfRequirement, RoleOrder, RoleRequirement, SessionRequirement, csrf_requirement,
    role_requirement, session_requirement,
};
pub use rsa_verify::{RsaPublicKey, verify_rs256};
pub use session::SessionManager;
pub use session_config::{CreatedSession, MAX_PREVIOUS_SECRETS, Session, SessionConfig};
pub use util::{Clock, RandomSource};
pub use version::VersionCheck;
