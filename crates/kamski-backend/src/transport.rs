//! The transport declaration (spec B-18, S-01): how widely the
//! serving processes share state, and where the client IP comes
//! from. The declaration exists so a store cannot silently weaken a
//! guarantee when the deployment changes: on a multi-process
//! transport (Workers isolates, several replicas) each process
//! would keep its own copy of a process-scope store, splitting a
//! rate-limit counter and hiding idempotency claims from each
//! other, so such a router refuses to start.

use kamski_core::DeclarationError;
use kamski_stores::Scope;

use crate::declare::{fail, valid_header_name};
use crate::rate_limit::{OnMissingIp, RateLimitKey};
use crate::types::Auth;
use crate::{Endpoint, Router};

/// The scope of a store an endpoint or one of its requirements
/// depends on, declared so a multi-process transport can refuse a
/// process-scope store at registration instead of splitting its
/// state per process (spec B-50). Rate-limit and idempotency stores
/// carry their scope in their own declaration and need no entry
/// here; a session requirement's store is the motivating case,
/// because the `Requirement` trait itself exposes no scope, so the
/// requirement's owner declares it beside the endpoint (the auth
/// crate's helpers do this for its session requirement and its
/// session-issuing endpoints).
///
/// `owner` is `"endpoint"` for a store the handler itself uses, or
/// the name of the requirement that uses it. `store` names the
/// store for the error message, for example `"session"`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoreScopeDeclaration {
    pub owner: String,
    pub store: String,
    pub scope: Scope,
}

impl StoreScopeDeclaration {
    pub fn new(owner: &str, store: &str, scope: Scope) -> StoreScopeDeclaration {
        StoreScopeDeclaration {
            owner: owner.to_string(),
            store: store.to_string(),
            scope,
        }
    }

    /// A store the endpoint handler itself uses, for example the
    /// session store a login endpoint issues sessions into.
    pub fn endpoint(store: &str, scope: Scope) -> StoreScopeDeclaration {
        StoreScopeDeclaration::new("endpoint", store, scope)
    }

    /// A store the named requirement uses, for example the session
    /// store behind a `"session"` requirement.
    pub fn requirement(requirement: &str, store: &str, scope: Scope) -> StoreScopeDeclaration {
        StoreScopeDeclaration::new(requirement, store, scope)
    }
}

/// Declaration-time checks for store scope declarations: the owner
/// must name the endpoint or a declared requirement (anything else
/// would be inert), one store is declared once per owner, and a
/// requirement providing the `session` capability must declare its
/// store scope, so a session store can never hide its scope from
/// the transport check.
pub(crate) fn check_store_scope_declarations(
    label: &str,
    auth: &Auth,
    declarations: &[StoreScopeDeclaration],
) -> Result<(), DeclarationError> {
    let requirements: &[Box<dyn kamski_core::Requirement>] = match auth {
        Auth::Public => &[],
        Auth::Requires(requirements) => requirements,
    };
    for (index, declaration) in declarations.iter().enumerate() {
        if declaration.owner.is_empty()
            || declaration.store.is_empty()
            || declaration.owner.chars().any(char::is_control)
            || declaration.store.chars().any(char::is_control)
        {
            return Err(fail(
                label,
                format!(
                    "store scope declaration {} has an empty or control-character \
                     owner or store name; declare StoreScopeDeclaration::endpoint \
                     or ::requirement with the store's name, for example \"session\"",
                    index + 1
                ),
            ));
        }
        if declaration.owner != "endpoint"
            && !requirements.iter().any(|r| r.name() == declaration.owner)
        {
            return Err(fail(
                label,
                format!(
                    "store scope declaration names owner {:?}, which is neither \
                     the endpoint nor a declared requirement, so it would never \
                     be checked; name the requirement that uses the store, or \
                     declare it with StoreScopeDeclaration::endpoint",
                    declaration.owner
                ),
            ));
        }
        if declarations[..index]
            .iter()
            .any(|earlier| earlier.owner == declaration.owner && earlier.store == declaration.store)
        {
            return Err(fail(
                label,
                format!(
                    "store {:?} is declared twice for owner {:?}; declare each \
                     store's scope once",
                    declaration.store, declaration.owner
                ),
            ));
        }
    }
    for requirement in requirements {
        if requirement.provides().iter().any(|c| c.name == "session")
            && !declarations.iter().any(|d| d.owner == requirement.name())
        {
            return Err(fail(
                label,
                format!(
                    "requirement {:?} provides the session capability but declares \
                     no store scope, so a multi-process transport cannot tell \
                     whether its session store would split per process; declare \
                     .store_scopes(vec![StoreScopeDeclaration::requirement({:?}, \
                     \"session\", scope)]) with the session store's scope — the \
                     auth crate's session_requirement_store_scope helper builds \
                     exactly this",
                    requirement.name(),
                    requirement.name()
                ),
            ));
        }
    }
    Ok(())
}

/// How the transport's processes share state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TransportScope {
    /// One process serves everything (a single Node/Rust process).
    /// Process-scope stores are honest here.
    SingleProcess,
    /// Many processes or isolates serve concurrently (Workers,
    /// replicas). Rate-limit and idempotency stores must declare
    /// host or shared scope, and an ip limit that rejects unknown
    /// IPs needs a declared trusted client-IP header.
    MultiProcess,
}

/// What the application declares about its transport. The transport
/// still supplies the client IP itself (from the socket peer, or by
/// reading the trusted header it declared here and calling
/// `DispatchContext::set_client_ip`); the framework never reads
/// forwarding headers on its own.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TransportDeclaration {
    pub scope: TransportScope,
    pub trusted_client_ip_header: Option<String>,
}

impl TransportDeclaration {
    pub fn single_process() -> TransportDeclaration {
        TransportDeclaration {
            scope: TransportScope::SingleProcess,
            trusted_client_ip_header: None,
        }
    }

    pub fn multi_process() -> TransportDeclaration {
        TransportDeclaration {
            scope: TransportScope::MultiProcess,
            trusted_client_ip_header: None,
        }
    }

    /// The header the transport trusts for the client IP, set by the
    /// platform in front of it (for example `cf-connecting-ip`).
    pub fn trusted_client_ip_header(mut self, name: &str) -> TransportDeclaration {
        self.trusted_client_ip_header = Some(name.to_ascii_lowercase());
        self
    }
}

impl Router {
    /// Declare the transport this router serves on. Checked against
    /// every endpoint already registered, and every later
    /// registration is checked against it, so the refusal surfaces
    /// at startup rather than at the first request.
    pub fn declare_transport(
        &mut self,
        declaration: TransportDeclaration,
    ) -> Result<(), DeclarationError> {
        if let Some(header) = &declaration.trusted_client_ip_header
            && !valid_header_name(header)
        {
            return Err(DeclarationError(format!(
                "transport trusted client IP header {header:?} is not a valid \
                 header name; declare the header the platform sets, such as \
                 \"cf-connecting-ip\""
            )));
        }
        for endpoint in &self.endpoints {
            check_endpoint_transport(endpoint, &declaration)?;
        }
        self.transport = Some(declaration);
        Ok(())
    }

    pub fn transport_declaration(&self) -> Option<&TransportDeclaration> {
        self.transport.as_ref()
    }
}

pub(crate) fn check_endpoint_transport(
    endpoint: &Endpoint,
    declaration: &TransportDeclaration,
) -> Result<(), DeclarationError> {
    if declaration.scope != TransportScope::MultiProcess {
        return Ok(());
    }
    let label = format!("endpoint {} {}", endpoint.method_name, endpoint.path);
    for declaration in &endpoint.store_scopes {
        if declaration.scope == Scope::Process {
            return Err(DeclarationError(format!(
                "{label}: the {:?} store declared for {:?} has process scope, \
                 but the transport is multi-process, so each process would \
                 keep its own copy and state written by one would be invisible \
                 to another (a session issued by one process would not read \
                 back on the next); supply a host- or shared-scope store, or \
                 declare a single-process transport",
                declaration.store, declaration.owner
            )));
        }
    }
    for (index, limit) in endpoint.rate_limits.iter().enumerate() {
        if limit.store.scope() == Scope::Process {
            return Err(DeclarationError(format!(
                "{label}: rate limit {} uses a process-scope store, but the \
                 transport is multi-process, so each process would count \
                 separately and the limit would split; supply a host- or \
                 shared-scope rate limit store, or declare a single-process \
                 transport",
                index + 1
            )));
        }
        if matches!(limit.key, RateLimitKey::Ip)
            && limit.on_missing_ip == Some(OnMissingIp::Reject)
            && declaration.trusted_client_ip_header.is_none()
        {
            return Err(DeclarationError(format!(
                "{label}: rate limit {} keys by ip and rejects unknown IPs, \
                 but the multi-process transport declares no trusted client \
                 IP header, so every request would be refused; declare \
                 trusted_client_ip_header naming the header the platform \
                 sets, or share the unknown-IP bucket",
                index + 1
            )));
        }
    }
    if let Some(idempotency) = &endpoint.idempotency
        && idempotency.store.scope() == Scope::Process
    {
        return Err(DeclarationError(format!(
            "{label}: the idempotency store declares process scope, but the \
             transport is multi-process, so a claim recorded by one process \
             would be invisible to another and a duplicate could execute \
             twice; supply a host- or shared-scope idempotency store, or \
             declare a single-process transport"
        )));
    }
    Ok(())
}
