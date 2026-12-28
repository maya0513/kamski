//! Mail outbox relay (spec A-17): claim due entries under a lease,
//! send through the app's sender seam, and record the outcome —
//! only the lease holder can. Failures back off exponentially
//! (base doubled per attempt, capped), the attempt budget ends in
//! a dead letter, and corrupt rows quarantined by the store are
//! reported after the rest of the claim is delivered, so one
//! poison row neither blocks later mail nor passes silently.
//!
//! Delivery is at-least-once: a lease can expire during a slow
//! send, so the sender receives the idempotency key to pass to the
//! provider for deduplication.

use std::sync::Arc;

use kamski_core::DeclarationError;
use kamski_stores::{
    Atomicity, BodyRetention, CorruptOutboxRow, MailMessage, MailOutboxStore, OutboxEntry, Scope,
    StoreError, check_scope, require_atomicity,
};

use crate::endpoint_common::random_bytes;
use crate::util::{Clock, RandomSource, system_now_ms};

/// Relay policy declaration (A-17).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MailOutboxPolicy {
    pub backoff_base_ms: u64,
    pub backoff_max_ms: u64,
    pub lease_ms: u64,
    pub max_attempts: u32,
    pub body_retention: BodyRetention,
    /// Most entries one relay run claims.
    pub batch_limit: usize,
}

impl MailOutboxPolicy {
    pub fn new(
        backoff_base_ms: u64,
        backoff_max_ms: u64,
        lease_ms: u64,
        max_attempts: u32,
        body_retention: BodyRetention,
    ) -> Result<MailOutboxPolicy, DeclarationError> {
        let policy = MailOutboxPolicy {
            backoff_base_ms,
            backoff_max_ms,
            lease_ms,
            max_attempts,
            body_retention,
            batch_limit: 100,
        };
        policy.validate()?;
        Ok(policy)
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        if self.backoff_base_ms == 0 {
            return Err(DeclarationError(
                "mail outbox policy backoff_base_ms is 0; declare a positive \
                 base delay so a failing provider is not retried in a tight loop"
                    .to_string(),
            ));
        }
        if self.backoff_max_ms < self.backoff_base_ms {
            return Err(DeclarationError(format!(
                "mail outbox policy backoff_max_ms {} is below \
                 backoff_base_ms {}; declare a cap at or above the base",
                self.backoff_max_ms, self.backoff_base_ms
            )));
        }
        if self.lease_ms == 0 {
            return Err(DeclarationError(
                "mail outbox policy lease_ms is 0; declare a lease longer than \
                 a send takes, so another relay does not claim the same entry"
                    .to_string(),
            ));
        }
        if self.max_attempts == 0 {
            return Err(DeclarationError(
                "mail outbox policy max_attempts is 0; declare at least 1 so \
                 claimed mail is attempted before it dead-letters"
                    .to_string(),
            ));
        }
        if self.batch_limit == 0 {
            return Err(DeclarationError(
                "mail outbox policy batch_limit is 0; declare at least 1 entry \
                 per relay run"
                    .to_string(),
            ));
        }
        Ok(())
    }

    /// Delay before the next attempt after `attempts` started
    /// attempts: base doubled per attempt, capped (A-17).
    pub fn backoff_ms(&self, attempts: u32) -> u64 {
        let doublings = attempts.saturating_sub(1).min(63);
        self.backoff_base_ms
            .saturating_mul(1u64.checked_shl(doublings).unwrap_or(u64::MAX))
            .min(self.backoff_max_ms)
    }
}

impl Default for MailOutboxPolicy {
    fn default() -> Self {
        MailOutboxPolicy {
            backoff_base_ms: 60_000,
            backoff_max_ms: 3_600_000,
            lease_ms: 60_000,
            max_attempts: 5,
            body_retention: BodyRetention::ClearOnTerminal,
            batch_limit: 100,
        }
    }
}

/// One delivery handed to the sender seam.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutboundMail {
    pub id: i64,
    /// Pass to the provider for deduplication: delivery is
    /// at-least-once (A-17).
    pub idempotency_key: String,
    pub message: MailMessage,
    /// Attempts started, including this one.
    pub attempt: u32,
}

/// The sender seam. The real transport (SMTP, provider API) is the
/// app's; the relay owns claiming, backoff, and recording.
pub trait MailSender: Send + Sync {
    fn send(&self, mail: &OutboundMail) -> Result<(), String>;
}

impl<F> MailSender for F
where
    F: Fn(&OutboundMail) -> Result<(), String> + Send + Sync,
{
    fn send(&self, mail: &OutboundMail) -> Result<(), String> {
        self(mail)
    }
}

/// What the guard decides for a claimed entry (A-17): send it, or
/// cancel it without sending (mail a later change superseded).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RelayGuard {
    Send,
    Cancel,
}

/// Guard seam, consulted after claiming, before sending. A guard
/// failure is recorded as a failed attempt.
pub type MailRelayGuard = Arc<dyn Fn(&OutboxEntry) -> Result<RelayGuard, String> + Send + Sync>;

/// What one relay run did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RelayReport {
    pub claimed: usize,
    pub sent: usize,
    pub failed: usize,
    pub dead_lettered: usize,
    pub cancelled: usize,
    /// Outcomes that could not be recorded because the lease was
    /// lost mid-send; the entry will be claimed again (and the
    /// sender's idempotency key is what deduplicates it).
    pub lease_lost: usize,
    /// Corrupt rows the store quarantined as dead letters during
    /// this claim, reported after delivery (A-17).
    pub corrupt: Vec<CorruptOutboxRow>,
}

/// Relay failure: a store error, or corrupt rows quarantined during
/// the claim. Corrupt rows are reported only after the readable
/// entries were delivered; the report rides along so the caller
/// sees what was sent before the error.
#[derive(Debug)]
pub enum RelayError {
    Store(StoreError),
    CorruptRows {
        report: RelayReport,
        message: String,
    },
}

impl std::fmt::Display for RelayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RelayError::Store(error) => write!(f, "mail outbox relay: {error}"),
            RelayError::CorruptRows { message, .. } => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for RelayError {}

impl From<StoreError> for RelayError {
    fn from(error: StoreError) -> Self {
        RelayError::Store(error)
    }
}

pub struct MailRelay {
    store: Arc<dyn MailOutboxStore>,
    policy: MailOutboxPolicy,
    guard: Option<MailRelayGuard>,
    clock: Option<Clock>,
    random: Option<RandomSource>,
}

impl MailRelay {
    /// Declare a relay over `store`. The outbox accepts
    /// transactional or single-process atomicity (A-18); a declared
    /// `expected_scope` is checked with `check_scope`.
    pub fn new(
        store: Arc<dyn MailOutboxStore>,
        policy: MailOutboxPolicy,
        expected_scope: Option<Scope>,
    ) -> Result<MailRelay, DeclarationError> {
        policy.validate()?;
        require_atomicity(
            "mail outbox relay",
            Atomicity::SingleProcess,
            store.atomicity(),
        )?;
        if let Some(scope) = expected_scope {
            check_scope("mail outbox relay", scope, store.scope())?;
        }
        Ok(MailRelay {
            store,
            policy,
            guard: None,
            clock: None,
            random: None,
        })
    }

    pub fn with_guard(mut self, guard: MailRelayGuard) -> MailRelay {
        self.guard = Some(guard);
        self
    }

    pub fn with_clock(mut self, clock: Clock) -> MailRelay {
        self.clock = Some(clock);
        self
    }

    pub fn with_random(mut self, random: RandomSource) -> MailRelay {
        self.random = Some(random);
        self
    }

    pub fn policy(&self) -> &MailOutboxPolicy {
        &self.policy
    }

    fn now_ms(&self) -> u64 {
        self.clock
            .as_ref()
            .map_or_else(system_now_ms, |clock| clock())
    }

    /// Claim one batch and deliver it. Corrupt rows quarantined by
    /// the claim are reported as `RelayError::CorruptRows` after
    /// the readable entries are delivered (A-17).
    pub fn relay_once(&self, sender: &dyn MailSender) -> Result<RelayReport, RelayError> {
        // A fresh holder identity per run: only this run can record
        // outcomes for the entries it claimed.
        let holder = format!(
            "relay-{}",
            crate::endpoint_common::b64url_encode(&random_bytes(&self.random, 16))
        );
        let claim = self
            .store
            .claim_due(&holder, self.policy.lease_ms, self.policy.batch_limit)?;
        let mut report = RelayReport {
            claimed: claim.claimed.len(),
            corrupt: claim.corrupt.clone(),
            ..RelayReport::default()
        };
        for entry in &claim.claimed {
            self.deliver(entry, &holder, sender, &mut report)?;
        }
        if claim.corrupt.is_empty() {
            return Ok(report);
        }
        let rows: Vec<String> = claim
            .corrupt
            .iter()
            .map(|row| {
                format!(
                    "id {} (idempotency key {:?}): {}",
                    row.id,
                    row.idempotency_key.as_deref().unwrap_or("<unreadable>"),
                    row.message
                )
            })
            .collect();
        Err(RelayError::CorruptRows {
            message: format!(
                "mail outbox relay quarantined {} corrupt row(s) as dead \
                 letters in the mail outbox table; fix or delete them there: {}",
                rows.len(),
                rows.join("; ")
            ),
            report,
        })
    }

    fn deliver(
        &self,
        entry: &OutboxEntry,
        holder: &str,
        sender: &dyn MailSender,
        report: &mut RelayReport,
    ) -> Result<(), RelayError> {
        if let Some(guard) = &self.guard {
            match guard(entry) {
                Ok(RelayGuard::Send) => {}
                Ok(RelayGuard::Cancel) => {
                    // The entry is under our lease, so the store's
                    // cancel (unleased entries only) cannot take it;
                    // record the cancellation as a terminal failure
                    // outcome instead, which is holder-only. The
                    // retention policy still applies.
                    let recorded = self.store.record_failure(
                        entry.id,
                        holder,
                        "cancelled by relay guard",
                        None,
                        self.policy.body_retention,
                    )?;
                    if recorded {
                        report.cancelled += 1;
                    } else {
                        report.lease_lost += 1;
                    }
                    return Ok(());
                }
                Err(cause) => {
                    return self.record_failure(entry, holder, &cause, report);
                }
            }
        }
        let outbound = OutboundMail {
            id: entry.id,
            idempotency_key: entry.idempotency_key.clone(),
            message: entry.message.clone(),
            attempt: entry.attempts,
        };
        match sender.send(&outbound) {
            Ok(()) => {
                if self
                    .store
                    .mark_sent(entry.id, holder, self.policy.body_retention)?
                {
                    report.sent += 1;
                } else {
                    report.lease_lost += 1;
                }
                Ok(())
            }
            Err(cause) => self.record_failure(entry, holder, &cause, report),
        }
    }

    fn record_failure(
        &self,
        entry: &OutboxEntry,
        holder: &str,
        cause: &str,
        report: &mut RelayReport,
    ) -> Result<(), RelayError> {
        let exhausted = entry.attempts >= self.policy.max_attempts;
        let retry_at = if exhausted {
            None
        } else {
            Some(
                self.now_ms()
                    .saturating_add(self.policy.backoff_ms(entry.attempts)),
            )
        };
        let recorded = self.store.record_failure(
            entry.id,
            holder,
            cause,
            retry_at,
            self.policy.body_retention,
        )?;
        if !recorded {
            report.lease_lost += 1;
        } else if exhausted {
            report.dead_lettered += 1;
        } else {
            report.failed += 1;
        }
        Ok(())
    }
}
