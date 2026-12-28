///|
/// Password reset and change store contracts (SPEC S-01, S-12,
/// A-15, A-16, A-18). Each operation is one atomic step:
/// - issue: invalidate the user's old tokens, record the new token
///   hash, and enqueue the mail together;
/// - redeem: claim the token, invalidate the user's other tokens,
///   write the new password hash, and increment the epoch together;
/// - change: check the expected hash, write the new hash, increment
///   the epoch, and invalidate reset tokens together.
/// Only token hashes are stored, never tokens. The credential record
/// is the application's account landing place (A-22); `put_credential`
/// is the seeding seam for account creation and migration.
#derive(Eq, Debug)
pub(all) struct CredentialRecord {
  user_id : String
  password_hash : String?
  epoch : Int64
}

///|
pub(open) trait PasswordResetStore {
  fn scope(Self) -> Scope
  fn atomicity(Self) -> Atomicity
  async fn issue(Self, String, String, Int64, Int64, MailEntry?) -> Result[
    Unit,
    StoreError,
  ]
  async fn redeem(Self, String, String, Int64) -> Result[String?, StoreError]
  async fn invalidate_user(Self, String) -> Result[Unit, StoreError]
  async fn get_credential(Self, String) -> Result[CredentialRecord?, StoreError]
  async fn put_credential(Self, CredentialRecord) -> Result[Unit, StoreError]
}

///|
#derive(Eq, Debug)
pub(all) enum ChangeOutcome {
  Changed(Int64)
  CredentialChanged
}

///|
pub(open) trait PasswordChangeStore {
  fn scope(Self) -> Scope
  fn atomicity(Self) -> Atomicity
  /// `expected_hash` is the hash verified a moment ago, or None when
  /// no credential hash exists yet (first change materializes it).
  /// A mismatch means the credential changed underneath and is
  /// reported as CredentialChanged, indistinguishable to the caller
  /// from a wrong current password (A-16).
  async fn change(Self, String, String?, String, Int64) -> Result[
    ChangeOutcome,
    StoreError,
  ]
  async fn get_credential(Self, String) -> Result[CredentialRecord?, StoreError]
}
