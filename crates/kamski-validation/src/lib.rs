//! Declaration-shaped validation for kamski (Rust prototype).
//!
//! A `Schema` is a plain value built with the builder functions below
//! (`string`, `object`, `coerce_number`, `file`, ...). Constraint
//! methods return `Result<Schema, DeclarationError>`: applying a
//! constraint to a kind it does not belong to, or declaring
//! contradictory bounds, is a declaration error at build time, never
//! silently ignored (spec V-10: one `DeclarationError` type, messages
//! naming the place, the cause, and the fix). The plain builders
//! (`object`, `union`, ...) return `Schema` directly and panic on a
//! malformed declaration (duplicate object keys, empty union), since
//! their contract signature has no error channel.
//!
//! Validation is `Value`-centered: `validate` takes a JSON value and
//! returns the validated value (unknown keys stripped, absent optional
//! keys dropped, coerce schemas converted) or up to 100 issues
//! `{path, code, message, params}`. Issue messages come from the fixed
//! catalog in `validation_message` (spec V-03), which i18n overrides
//! key on by code.
//!
//! Every schema describes itself (`Schema::description`, spec V-02) in
//! a JSON shape OpenAPI generation, placement rules, and form metadata
//! consume; `undescribed` models a hand-written schema with no
//! description, and any composite containing one loses its description
//! as a whole. There is no Standard Schema compatibility surface
//! (spec V-04, dropped by ruling).

mod checks;
mod description;
mod issue;
mod messages;
mod schema;
mod validate;

pub use issue::{DeclarationError, Issue, PathSegment};
pub use messages::{VALIDATION_MESSAGE_CODES, message_template, validation_message};
pub use schema::{
    FileOptions, Schema, array, boolean, coerce_boolean, coerce_number, date, email, file, literal,
    null, number, object, optional, reference, string, undescribed, union,
};
pub use serde_json::{Map, Value};
pub use validate::validate;
