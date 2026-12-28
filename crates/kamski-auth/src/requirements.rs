//! Requirements for endpoints: session, CSRF (token + origin), and
//! role. Each declares the capabilities it provides and requires, so
//! `check_requirement_dependencies` verifies the wiring at
//! declaration time: a CSRF or role requirement only accepts a
//! session from the same manager instance.

use std::sync::Arc;

use kamski_backend::StoreScopeDeclaration;
use kamski_core::{Capability, DeclarationError, Prior, Request, Requirement, Response};
use kamski_stores::Scope;
use serde_json::{Value, json};

use crate::origin::{OriginCheck, check_request_origin};
use crate::session::SessionManager;

pub struct SessionRequirement {
    manager: Arc<SessionManager>,
    provides: [Capability; 1],
}

impl Requirement for SessionRequirement {
    fn name(&self) -> &str {
        "session"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn resolve(&self, req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        match self.manager.read_session(req) {
            Ok(Some(session)) => Ok(json!({
                "id": session.id,
                "data": session.data,
                "expiresAtMs": session.expires_at_ms,
                "setCookies": session.set_cookies,
            })),
            Ok(None) => Err(Response::error(401, "unauthorized")),
            // A store failure is not "signed out": fail closed with
            // a 500 rather than a 401 (spec §9 revision).
            Err(_) => Err(Response::error(500, "internal_error")),
        }
    }
}

pub fn session_requirement(manager: Arc<SessionManager>) -> SessionRequirement {
    let provides = [manager.session_capability()];
    SessionRequirement { manager, provides }
}

impl SessionRequirement {
    /// The scope of the session store behind this requirement,
    /// exposed so the endpoint declaration can carry it to the
    /// transport check (spec B-50).
    pub fn store_scope(&self) -> Scope {
        self.manager.store_scope()
    }
}

/// The store scope declaration an endpoint with this manager's
/// session requirement declares beside it
/// (`.store_scopes(vec![session_requirement_store_scope(&manager)])`),
/// so a multi-process transport refuses a process-scope session
/// store at registration instead of splitting sessions per
/// process.
pub fn session_requirement_store_scope(manager: &SessionManager) -> StoreScopeDeclaration {
    StoreScopeDeclaration::requirement("session", "session", manager.store_scope())
}

/// The store scope declaration for an endpoint that itself uses
/// the session store without a session requirement — login, the
/// OAuth callback, passkey authentication — where the handler
/// issues the session.
pub fn endpoint_session_store_scope(manager: &SessionManager) -> StoreScopeDeclaration {
    StoreScopeDeclaration::endpoint("session", manager.store_scope())
}

pub struct CsrfRequirement {
    manager: Arc<SessionManager>,
    provides: [Capability; 1],
    requires: [Capability; 1],
}

impl Requirement for CsrfRequirement {
    fn name(&self) -> &str {
        "csrf"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn requires(&self) -> &[Capability] {
        &self.requires
    }

    fn resolve(&self, req: &Request, prior: &Prior<'_>) -> Result<Value, Response> {
        // The session value must come from the same manager instance:
        // declaration-time checking enforces the ordering, and looking
        // the value up by that exact capability keeps a direct call
        // (or another manager's session) failing closed.
        let session_id = prior
            .get_capability(self.manager.session_capability())
            .and_then(|value| value.get("id"))
            .and_then(Value::as_str);
        let token_ok = match (session_id, req.header("x-csrf-token")) {
            (Some(id), Some(token)) => self.manager.verify_csrf_token(id, token),
            _ => false,
        };
        let origin_ok = self.manager.origin_check() == OriginCheck::Disabled
            || check_request_origin(req, self.manager.origin_scheme()).is_ok();
        if token_ok && origin_ok {
            Ok(Value::Bool(true))
        } else {
            Err(Response::error(403, "csrf_failed"))
        }
    }
}

pub fn csrf_requirement(manager: Arc<SessionManager>) -> CsrfRequirement {
    let provides = [manager.csrf_capability()];
    let requires = [manager.session_capability()];
    CsrfRequirement {
        manager,
        provides,
        requires,
    }
}

/// An ordered role list with a minimum: a role is allowed when it
/// appears at or after the minimum. Unknown roles are never allowed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoleOrder {
    order: Vec<String>,
    minimum_index: usize,
}

impl RoleOrder {
    pub fn new(order: Vec<String>, minimum: &str) -> Result<RoleOrder, DeclarationError> {
        if order.is_empty() {
            return Err(DeclarationError(
                "role requirement declares an empty role order; declare the roles \
                 from lowest to highest, for example [\"viewer\", \"editor\", \
                 \"admin\"]"
                    .to_string(),
            ));
        }
        for (index, role) in order.iter().enumerate() {
            if role.is_empty() {
                return Err(DeclarationError(format!(
                    "role requirement role order entry {} is empty; name every \
                     role in the order",
                    index + 1
                )));
            }
            if order[..index].contains(role) {
                return Err(DeclarationError(format!(
                    "role requirement role order lists {role:?} twice; list each \
                     role once, from lowest to highest"
                )));
            }
        }
        let Some(minimum_index) = order.iter().position(|role| role == minimum) else {
            return Err(DeclarationError(format!(
                "role requirement minimum role {minimum:?} is not in the declared \
                 order {order:?}; declare the minimum as one of the ordered roles"
            )));
        };
        Ok(RoleOrder {
            order,
            minimum_index,
        })
    }

    pub fn allows(&self, role: &str) -> bool {
        self.order
            .iter()
            .position(|candidate| candidate == role)
            .is_some_and(|index| index >= self.minimum_index)
    }
}

pub struct RoleRequirement {
    provides: [Capability; 1],
    requires: [Capability; 1],
    order: RoleOrder,
    role_field: String,
}

impl Requirement for RoleRequirement {
    fn name(&self) -> &str {
        "role"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn requires(&self) -> &[Capability] {
        &self.requires
    }

    fn resolve(&self, _req: &Request, prior: &Prior<'_>) -> Result<Value, Response> {
        let session = self
            .requires
            .first()
            .and_then(|capability| prior.get_capability(*capability));
        let role = session
            .and_then(|value| value.get("data"))
            .and_then(|data| data.get(&self.role_field))
            .and_then(Value::as_str);
        match role {
            Some(role) if self.order.allows(role) => Ok(json!({ "role": role })),
            _ => Err(Response::error(403, "forbidden")),
        }
    }
}

/// Require the session's role (data field `role` by default) to be
/// at least `minimum` in `order`. Declare after the session
/// requirement of the same manager.
pub fn role_requirement(
    manager: Arc<SessionManager>,
    order: Vec<String>,
    minimum: &str,
) -> Result<RoleRequirement, DeclarationError> {
    Ok(RoleRequirement {
        provides: [Capability::new("role", manager.instance_id())],
        requires: [manager.session_capability()],
        order: RoleOrder::new(order, minimum)?,
        role_field: "role".to_string(),
    })
}

impl RoleRequirement {
    /// Read the role from a different session-data field.
    pub fn with_role_field(mut self, field: impl Into<String>) -> RoleRequirement {
        self.role_field = field.into();
        self
    }
}
