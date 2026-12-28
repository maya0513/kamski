//! Store contracts and implementations for kamski (spec §4).
//!
//! Every contract — session, rate limit, endpoint idempotency, job
//! dedupe, auth state, mail outbox, password reset, password
//! change, object, page cache — self-declares its `Scope`
//! (process/host/shared, S-01), and the contracts with a multi-step
//! atomic requirement also declare their `Atomicity` (A-18). A
//! store that cannot meet a contract's atomicity is rejected where
//! the framework receives it, never silently weakened.
//!
//! Every operation returns `StoreResult`: backend failures are
//! `StoreError::Unavailable`, unreadable stored data is
//! `StoreError::Corrupt`, and caller contract violations are
//! `StoreError::InvalidArgument` naming the argument, the cause,
//! and the fix. A failure is never disguised as an absent entry —
//! callers fail closed (spec §9 revision).
//!
//! Implementations: in-memory stores (process scope) for each
//! contract, and `SqliteStores` (host scope on a file, process on
//! `:memory:`) implementing all of them over one connection, which
//! is what makes the password reset/change and mail outbox
//! transactions real. Time is injectable through `Clock` so expiry,
//! windows, and leases test deterministically. Values are cloned
//! in and out; callers cannot mutate stored state through a
//! reference they hold.
//!
//! Store encryption (S-10) is deferred by ruling (Q-14): entries
//! are stored as given.

mod auth_state;
mod clock;
mod contract;
mod error;
mod idempotency;
mod job_dedupe;
mod mail_outbox;
mod mail_outbox_memory;
mod memory;
mod object;
mod page_cache;
mod password;
mod rate_limit;
mod session;
mod sqlite;

pub use auth_state::{AuthStateStore, MemoryAuthStateStore};
pub use clock::{Clock, FixedClock, SystemClock};
pub use contract::{Atomicity, Scope, check_scope, require_atomicity};
pub use error::{StoreError, StoreResult};
pub use idempotency::{
    ClaimOutcome, EndpointIdempotencyStore, IdempotencyRecord, IdempotencyState,
    MemoryIdempotencyStore, StoredResponse,
};
pub use job_dedupe::{
    JobClaimOutcome, JobDedupeRecord, JobDedupeState, JobDedupeStore, MemoryJobDedupeStore,
};
pub use mail_outbox::{
    BodyRetention, ClaimDue, CorruptOutboxRow, InsertOutcome, MailMessage, MailOutboxStore,
    OutboxEntry, OutboxStatus,
};
pub use mail_outbox_memory::MemoryMailOutboxStore;
pub use memory::MemoryStore;
pub use object::{MemoryObjectStore, ObjectListPage, ObjectMeta, ObjectStore, StoredObject};
pub use page_cache::{MemoryPageCacheStore, PageCacheEntry, PageCacheStore, TagSnapshot};
pub use password::{
    ChangeOutcome, Credential, CredentialTable, ExpectedHash, MemoryPasswordStore, OutboxInsert,
    PasswordChangeStore, PasswordResetStore, RedeemOutcome,
};
pub use rate_limit::{
    MemoryRateLimitStore, RateDecision, RateLimitStore, RateTransition, rate_consume, rate_peek,
    rate_record,
};
pub use session::{MemorySessionStore, SessionRecord, SessionStore};
pub use sqlite::{SqliteOptions, SqliteStores};
