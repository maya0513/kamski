//! The one error type every store contract returns (spec §4, §9
//! revision: the first fallible store introduces `StoreError` and it
//! propagates through every call; a store failure must never be
//! disguised as "absent" — callers fail closed, e.g. 500, not 401).

use std::fmt;

/// Classification shared by all store contracts. The variants separate
/// what the caller should do next:
///
/// - `InvalidArgument`: the caller broke the contract (empty key,
///   zero limit, oversized value...). Retrying unchanged will fail
///   again; the message names the argument, the cause, and the fix.
/// - `Corrupt`: data already in the store cannot be read back (bad
///   JSON, schema mismatch). The message names the store and the
///   entry so an operator can find and fix or delete the row.
/// - `Unavailable`: the backend itself failed (I/O, database error,
///   lock contention). The operation did not take effect; retrying
///   may succeed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StoreError {
    InvalidArgument(String),
    Corrupt(String),
    Unavailable(String),
}

impl StoreError {
    pub fn invalid_argument(message: impl Into<String>) -> StoreError {
        StoreError::InvalidArgument(message.into())
    }

    pub fn corrupt(message: impl Into<String>) -> StoreError {
        StoreError::Corrupt(message.into())
    }

    pub fn unavailable(message: impl Into<String>) -> StoreError {
        StoreError::Unavailable(message.into())
    }

    /// Stable machine-readable classification: `"invalid_argument"`,
    /// `"corrupt"`, or `"unavailable"`.
    pub fn kind(&self) -> &'static str {
        match self {
            StoreError::InvalidArgument(_) => "invalid_argument",
            StoreError::Corrupt(_) => "corrupt",
            StoreError::Unavailable(_) => "unavailable",
        }
    }

    /// Whether retrying the same call unchanged may succeed. Only a
    /// backend failure qualifies; a contract violation or corrupt row
    /// needs a change first.
    pub fn is_retryable(&self) -> bool {
        matches!(self, StoreError::Unavailable(_))
    }

    pub fn message(&self) -> &str {
        match self {
            StoreError::InvalidArgument(m)
            | StoreError::Corrupt(m)
            | StoreError::Unavailable(m) => m,
        }
    }
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "store {}: {}", self.kind(), self.message())
    }
}

impl std::error::Error for StoreError {}

pub type StoreResult<T> = Result<T, StoreError>;
