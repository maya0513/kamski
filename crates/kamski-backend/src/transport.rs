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

use crate::declare::valid_header_name;
use crate::rate_limit::{OnMissingIp, RateLimitKey};
use crate::{Endpoint, Router};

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
