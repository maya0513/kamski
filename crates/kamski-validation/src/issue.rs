use serde::ser::{Serialize, Serializer};
use serde_json::{Map, Value};
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PathSegment {
    Key(String),
    Index(usize),
}

impl Serialize for PathSegment {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            PathSegment::Key(key) => serializer.serialize_str(key),
            PathSegment::Index(index) => serializer.serialize_u64(*index as u64),
        }
    }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Issue {
    pub path: Vec<PathSegment>,
    pub code: &'static str,
    pub message: String,
    pub params: Map<String, Value>,
}

impl Issue {
    pub fn new(
        path: Vec<PathSegment>,
        code: &'static str,
        message: impl Into<String>,
        params: Map<String, Value>,
    ) -> Self {
        Issue {
            path,
            code,
            message: message.into(),
            params,
        }
    }
}

/// A declaration-time error: the declaration itself is wrong, as opposed to
/// a runtime value failing validation. Messages name the place, the cause,
/// and how to fix it. Defined here (the lowest crate) and re-exported by
/// kamski-core so the whole workspace shares one declaration error type.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeclarationError(pub String);

impl fmt::Display for DeclarationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for DeclarationError {}
