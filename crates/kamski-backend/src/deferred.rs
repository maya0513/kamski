//! Deferred values bound once from the environment (spec B-35).

use std::sync::{Arc, Mutex};

use kamski_core::DeclarationError;

use crate::site_env::EnvValues;

/// A value initialized once from the environment at bind time
/// (spec B-35): binding again from a different environment is
/// refused, a failed bind may be retried, and reading before bind is
/// an error naming the declaration.
type DeferredInit<T> = Arc<dyn Fn(&EnvValues) -> Result<T, String> + Send + Sync>;

pub struct Deferred<T> {
    name: String,
    init: DeferredInit<T>,
    state: Mutex<Option<(usize, Arc<T>)>>,
}

impl<T> Deferred<T> {
    pub fn new<F>(name: &str, init: F) -> Deferred<T>
    where
        F: Fn(&EnvValues) -> Result<T, String> + Send + Sync + 'static,
    {
        Deferred {
            name: name.to_string(),
            init: Arc::new(init),
            state: Mutex::new(None),
        }
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn is_bound(&self) -> bool {
        self.state.lock().map(|s| s.is_some()).unwrap_or(false)
    }

    pub fn get(&self) -> Result<Arc<T>, DeclarationError> {
        match self.state.lock() {
            Ok(state) => match &*state {
                Some((_, value)) => Ok(value.clone()),
                None => Err(DeclarationError(format!(
                    "deferred value {:?} is read before it is bound; enumerate it \
                     in bind_deferred so the environment initializes it first",
                    self.name
                ))),
            },
            Err(_) => Err(DeclarationError(format!(
                "deferred value {:?} is poisoned by a panicked bind; restart the \
                 process",
                self.name
            ))),
        }
    }

    fn bind(&self, env: &EnvValues, env_identity: usize) -> Result<(), DeclarationError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| DeclarationError(format!("deferred value {:?} is poisoned", self.name)))?;
        if let Some((bound_identity, _)) = &*state {
            if *bound_identity == env_identity {
                return Ok(());
            }
            return Err(DeclarationError(format!(
                "deferred value {:?} is already bound from a different \
                 environment; bind each deferred value once, from one environment",
                self.name
            )));
        }
        let value = (self.init)(env).map_err(|cause| {
            DeclarationError(format!(
                "deferred value {:?} failed to initialize: {cause}",
                self.name
            ))
        })?;
        *state = Some((env_identity, Arc::new(value)));
        Ok(())
    }
}

/// Bind every enumerated deferred value from the environment, in
/// order (spec B-35). The enumeration is the whole declaration: an
/// empty list or a repeated entry is a declaration error, and when
/// one entry fails the error names its index while earlier entries
/// stay bound.
pub fn bind_deferred<T>(
    env: &EnvValues,
    deferred: &[&Deferred<T>],
) -> Result<(), DeclarationError> {
    if deferred.is_empty() {
        return Err(DeclarationError(
            "bind_deferred enumerates no deferred values; list every deferred \
             value to bind, or remove the call"
                .into(),
        ));
    }
    for (index, entry) in deferred.iter().enumerate() {
        if deferred[..index]
            .iter()
            .any(|earlier| std::ptr::eq(*earlier, *entry))
        {
            return Err(DeclarationError(format!(
                "bind_deferred entry {index} ({:?}) is listed twice; enumerate \
                 each deferred value once",
                entry.name()
            )));
        }
    }
    let env_identity = env as *const EnvValues as usize;
    for (index, entry) in deferred.iter().enumerate() {
        entry.bind(env, env_identity).map_err(|error| {
            DeclarationError(format!(
                "bind_deferred entry {index} ({:?}) failed: {error}; entries \
                 before it stay bound",
                entry.name()
            ))
        })?;
    }
    Ok(())
}
