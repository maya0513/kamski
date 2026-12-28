//! Deferred session store and manager (spec A-07, S-01): declare
//! the scope up front, declare requirements against the deferred
//! manager before it is bound, and bind the real store once —
//! `check_scope` rejects a store whose own scope disagrees with
//! the declaration. Resolving a requirement before bind fails
//! closed with a 500, never as "signed out".

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::StoreScopeDeclaration;
use kamski_core::{Capability, DeclarationError, Prior, Request, Requirement, Response};
use kamski_stores::{Scope, SessionRecord, SessionStore, StoreError, StoreResult, check_scope};
use serde_json::{Value, json};

use crate::origin::{OriginCheck, check_request_origin};
use crate::requirements::RoleOrder;
use crate::session::{SessionManager, lock};
use crate::session_config::SessionConfig;

fn unbound(what: &str) -> StoreError {
    StoreError::unavailable(format!(
        "deferred {what} is used before it is bound; bind the real store \
         at startup before serving requests"
    ))
}

/// A session store declared by scope and bound once. It implements
/// `SessionStore` by delegation, so a `SessionManager` can be
/// declared over it before the real store exists.
pub struct DeferredSessionStore {
    declared_scope: Scope,
    bound: Mutex<Option<Arc<dyn SessionStore>>>,
}

impl DeferredSessionStore {
    pub fn declare(scope: Scope) -> DeferredSessionStore {
        DeferredSessionStore {
            declared_scope: scope,
            bound: Mutex::new(None),
        }
    }

    pub fn declared_scope(&self) -> Scope {
        self.declared_scope
    }

    pub fn is_bound(&self) -> bool {
        lock(&self.bound).is_some()
    }

    /// Bind the real store. Its own scope must match the declared
    /// scope; binding the same store again is a no-op, binding a
    /// different one is a declaration error.
    pub fn bind(&self, store: Arc<dyn SessionStore>) -> Result<(), DeclarationError> {
        check_scope("deferred session store", self.declared_scope, store.scope())?;
        let mut bound = lock(&self.bound);
        match &*bound {
            Some(existing) if Arc::ptr_eq(existing, &store) => Ok(()),
            Some(_) => Err(DeclarationError(
                "deferred session store is already bound to a different store; \
                 bind it once, to the store the declaration was made for"
                    .to_string(),
            )),
            None => {
                *bound = Some(store);
                Ok(())
            }
        }
    }

    fn store(&self) -> StoreResult<Arc<dyn SessionStore>> {
        lock(&self.bound)
            .clone()
            .ok_or_else(|| unbound("session store"))
    }
}

impl SessionStore for DeferredSessionStore {
    fn get(&self, id: &str) -> StoreResult<Option<SessionRecord>> {
        self.store()?.get(id)
    }

    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) -> StoreResult<()> {
        self.store()?.set(id, data, ttl_seconds)
    }

    fn delete(&self, id: &str) -> StoreResult<()> {
        self.store()?.delete(id)
    }

    fn scope(&self) -> Scope {
        self.declared_scope
    }

    fn update_if_present(
        &self,
        id: &str,
        data: Value,
        ttl_seconds: Option<u64>,
    ) -> StoreResult<bool> {
        self.store()?.update_if_present(id, data, ttl_seconds)
    }
}

/// Builds the session config once the real store is bound; the
/// factory receives the bound store.
pub type SessionConfigFactory = Arc<dyn Fn(Arc<dyn SessionStore>) -> SessionConfig + Send + Sync>;

/// A session manager declared before its store exists. Its
/// requirements carry a stable capability instance from declaration
/// time, so declaration-time capability checking covers endpoints
/// declared before bind; resolution delegates to the bound manager.
type BoundManager = (Arc<dyn SessionStore>, Arc<SessionManager>);

pub struct DeferredSessionManager {
    declared_scope: Scope,
    instance_id: u64,
    factory: SessionConfigFactory,
    bound: Mutex<Option<BoundManager>>,
}

impl DeferredSessionManager {
    pub fn declare(scope: Scope, factory: SessionConfigFactory) -> DeferredSessionManager {
        static NEXT_INSTANCE_ID: AtomicU64 = AtomicU64::new(1_000_000);
        DeferredSessionManager {
            declared_scope: scope,
            instance_id: NEXT_INSTANCE_ID.fetch_add(1, Ordering::Relaxed),
            factory,
            bound: Mutex::new(None),
        }
    }

    pub fn declared_scope(&self) -> Scope {
        self.declared_scope
    }

    /// The store scope declaration for an endpoint declaring this
    /// manager's session requirement, from the scope declared up
    /// front — bind checks the real store against it, so the
    /// transport check is honest before bind (spec B-50).
    pub fn requirement_store_scope(&self) -> StoreScopeDeclaration {
        StoreScopeDeclaration::requirement("session", "session", self.declared_scope)
    }

    /// The store scope declaration for an endpoint that itself
    /// issues sessions through this manager.
    pub fn endpoint_store_scope(&self) -> StoreScopeDeclaration {
        StoreScopeDeclaration::endpoint("session", self.declared_scope)
    }

    pub fn is_bound(&self) -> bool {
        lock(&self.bound).is_some()
    }

    pub fn session_capability(&self) -> Capability {
        Capability::new("session", self.instance_id)
    }

    pub fn csrf_capability(&self) -> Capability {
        Capability::new("csrf", self.instance_id)
    }

    /// Bind the real store: scope-checked, then the manager is
    /// built from the declared factory. Binding the same store
    /// again is a no-op; a different store is a declaration error.
    pub fn bind(&self, store: Arc<dyn SessionStore>) -> Result<(), DeclarationError> {
        check_scope(
            "deferred session manager",
            self.declared_scope,
            store.scope(),
        )?;
        let mut bound = lock(&self.bound);
        match &*bound {
            Some((existing, _)) if Arc::ptr_eq(existing, &store) => Ok(()),
            Some(_) => Err(DeclarationError(
                "deferred session manager is already bound to a different \
                 store; bind it once, to the store the declaration was made for"
                    .to_string(),
            )),
            None => {
                let manager = SessionManager::new((self.factory)(store.clone()))?;
                *bound = Some((store, Arc::new(manager)));
                Ok(())
            }
        }
    }

    /// The bound manager, or a declaration error naming the missing
    /// bind.
    pub fn manager(&self) -> Result<Arc<SessionManager>, DeclarationError> {
        lock(&self.bound)
            .as_ref()
            .map(|(_, manager)| manager.clone())
            .ok_or_else(|| {
                DeclarationError(
                    "deferred session manager is read before it is bound; bind \
                     the real store at startup before serving requests"
                        .to_string(),
                )
            })
    }

    fn manager_or_500(&self) -> Result<Arc<SessionManager>, Response> {
        self.manager()
            .map_err(|_| Response::error(500, "internal_error"))
    }

    /// A session requirement declarable before bind.
    pub fn session_requirement(self: &Arc<Self>) -> DeferredSessionRequirement {
        DeferredSessionRequirement {
            deferred: self.clone(),
            provides: [self.session_capability()],
        }
    }

    /// A CSRF requirement bound to this deferred manager's session.
    pub fn csrf_requirement(self: &Arc<Self>) -> DeferredCsrfRequirement {
        DeferredCsrfRequirement {
            deferred: self.clone(),
            provides: [self.csrf_capability()],
            requires: [self.session_capability()],
        }
    }

    /// A role requirement bound to this deferred manager's session.
    pub fn role_requirement(
        self: &Arc<Self>,
        order: Vec<String>,
        minimum: &str,
    ) -> Result<DeferredRoleRequirement, DeclarationError> {
        Ok(DeferredRoleRequirement {
            provides: [Capability::new("role", self.instance_id)],
            requires: [self.session_capability()],
            order: RoleOrder::new(order, minimum)?,
            role_field: "role".to_string(),
        })
    }
}

pub struct DeferredSessionRequirement {
    deferred: Arc<DeferredSessionManager>,
    provides: [Capability; 1],
}

impl DeferredSessionRequirement {
    /// The declared scope of the session store behind this
    /// requirement, exposed for the transport check (spec B-50).
    pub fn store_scope(&self) -> Scope {
        self.deferred.declared_scope
    }
}

impl Requirement for DeferredSessionRequirement {
    fn name(&self) -> &str {
        "session"
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn resolve(&self, req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        let manager = self.deferred.manager_or_500()?;
        match manager.read_session(req) {
            Ok(Some(session)) => Ok(json!({
                "id": session.id,
                "data": session.data,
                "expiresAtMs": session.expires_at_ms,
                "setCookies": session.set_cookies,
            })),
            Ok(None) => Err(Response::error(401, "unauthorized")),
            Err(_) => Err(Response::error(500, "internal_error")),
        }
    }
}

pub struct DeferredCsrfRequirement {
    deferred: Arc<DeferredSessionManager>,
    provides: [Capability; 1],
    requires: [Capability; 1],
}

impl Requirement for DeferredCsrfRequirement {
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
        let manager = self.deferred.manager_or_500()?;
        let session_id = prior
            .get_capability(self.deferred.session_capability())
            .and_then(|value| value.get("id"))
            .and_then(Value::as_str);
        let token_ok = match (session_id, req.header("x-csrf-token")) {
            (Some(id), Some(token)) => manager.verify_csrf_token(id, token),
            _ => false,
        };
        let origin_ok = manager.origin_check() == OriginCheck::Disabled
            || check_request_origin(req, manager.origin_scheme()).is_ok();
        if token_ok && origin_ok {
            Ok(Value::Bool(true))
        } else {
            Err(Response::error(403, "csrf_failed"))
        }
    }
}

pub struct DeferredRoleRequirement {
    provides: [Capability; 1],
    requires: [Capability; 1],
    order: RoleOrder,
    role_field: String,
}

impl DeferredRoleRequirement {
    pub fn with_role_field(mut self, field: impl Into<String>) -> DeferredRoleRequirement {
        self.role_field = field.into();
        self
    }
}

impl Requirement for DeferredRoleRequirement {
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
        let role = prior
            .get_capability(self.requires[0])
            .and_then(|value| value.get("data"))
            .and_then(|data| data.get(&self.role_field))
            .and_then(Value::as_str);
        match role {
            Some(role) if self.order.allows(role) => Ok(json!({ "role": role })),
            _ => Err(Response::error(403, "forbidden")),
        }
    }
}
