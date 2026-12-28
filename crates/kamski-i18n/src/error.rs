use std::fmt;

/// A runtime formatting failure: the declaration was fine, but this call
/// cannot produce a message (unknown locale or key, missing argument, or an
/// argument of the wrong type). Messages name the place, the cause, and how
/// to fix it, matching the workspace declaration-error convention.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FormatError(pub String);

impl FormatError {
    pub(crate) fn new(message: impl Into<String>) -> FormatError {
        FormatError(message.into())
    }
}

impl fmt::Display for FormatError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for FormatError {}

/// A message that does not parse. `position` is a byte offset into the
/// message source; the message names the reason and the fix.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MessageParseError {
    pub position: usize,
    pub message: String,
}

impl MessageParseError {
    pub(crate) fn new(position: usize, message: impl Into<String>) -> MessageParseError {
        MessageParseError {
            position,
            message: message.into(),
        }
    }
}

impl fmt::Display for MessageParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "message parse error at byte {}: {}",
            self.position, self.message
        )
    }
}

impl std::error::Error for MessageParseError {}
