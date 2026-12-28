//! Render/navigation modes, page errors, and the load/render contexts.

use crate::declaration_error;
use crate::html::Html;
use crate::island::{IslandRegistry, Trigger};
use kamski_core::{DeclarationError, ParamValue, Params, Request, Value};
use std::cell::RefCell;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderMode {
    Static,
    Server,
    Client,
}

impl RenderMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            RenderMode::Static => "static",
            RenderMode::Server => "server",
            RenderMode::Client => "client",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Navigation {
    Document,
    Swap,
    Spa,
}

impl Navigation {
    pub fn as_str(&self) -> &'static str {
        match self {
            Navigation::Document => "document",
            Navigation::Swap => "swap",
            Navigation::Spa => "spa",
        }
    }
}

/// How `load` (or rendering) can fail (spec F-05).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PageError {
    NotFound,
    Redirect {
        location: String,
        status: u16,
    },
    /// The message is for logs; the response body stays generic.
    Error(String),
}

impl PageError {
    pub fn redirect(location: &str) -> PageError {
        PageError::Redirect {
            location: location.to_string(),
            status: 302,
        }
    }

    pub fn redirect_with_status(
        location: &str,
        status: u16,
    ) -> Result<PageError, DeclarationError> {
        if ![301, 302, 303, 307, 308].contains(&status) {
            return Err(declaration_error(format!(
                "redirect status {status} is not a redirect status; use \
                 301, 302, 303, 307 or 308"
            )));
        }
        Ok(PageError::Redirect {
            location: location.to_string(),
            status,
        })
    }

    pub fn error(message: impl Into<String>) -> PageError {
        PageError::Error(message.into())
    }
}

/// What `load` sees. `query` is the parsed query object (first value
/// wins per key); the raw request stays available.
pub struct LoadCtx<'a> {
    pub request: &'a Request,
    pub params: &'a Params,
    pub query: &'a Value,
}

impl LoadCtx<'_> {
    pub fn param(&self, name: &str) -> Option<&str> {
        self.params.iter().find_map(|(key, value)| match value {
            ParamValue::Single(value) if key == name => Some(value.as_str()),
            _ => None,
        })
    }

    pub fn rest(&self, name: &str) -> Option<&[String]> {
        self.params.iter().find_map(|(key, value)| match value {
            ParamValue::Rest(values) if key == name => Some(values.as_slice()),
            _ => None,
        })
    }
}

/// What a render function sees: the props `load` returned, the route
/// params, and island placement. Placing an island records it as used
/// so its asset tags are injected into the document.
pub struct RenderCtx<'a> {
    props: &'a Value,
    params: &'a Params,
    pub request: &'a Request,
    islands: &'a IslandRegistry,
    used_islands: &'a RefCell<Vec<String>>,
}

impl<'a> RenderCtx<'a> {
    pub(crate) fn new(
        props: &'a Value,
        params: &'a Params,
        request: &'a Request,
        islands: &'a IslandRegistry,
        used_islands: &'a RefCell<Vec<String>>,
    ) -> RenderCtx<'a> {
        RenderCtx {
            props,
            params,
            request,
            islands,
            used_islands,
        }
    }

    pub fn props(&self) -> &Value {
        self.props
    }

    pub fn param(&self, name: &str) -> Option<&str> {
        self.params.iter().find_map(|(key, value)| match value {
            ParamValue::Single(value) if key == name => Some(value.as_str()),
            _ => None,
        })
    }

    pub fn rest(&self, name: &str) -> Option<&[String]> {
        self.params.iter().find_map(|(key, value)| match value {
            ParamValue::Rest(values) if key == name => Some(values.as_slice()),
            _ => None,
        })
    }

    /// Place an island with its declared trigger. `fallback` is the
    /// server-rendered content inside the marker element.
    pub fn island(&self, name: &str, props: &Value, fallback: Html) -> Result<Html, PageError> {
        let island = self.islands.get(name).ok_or_else(|| {
            PageError::Error(format!(
                "island {name:?} is not registered; register it on the \
                 frontend builder before placing it"
            ))
        })?;
        self.place(island, props, None, fallback)
    }

    /// Place an island with a trigger overriding the declaration.
    pub fn island_with(
        &self,
        name: &str,
        props: &Value,
        trigger: Trigger,
        fallback: Html,
    ) -> Result<Html, PageError> {
        let island = self.islands.get(name).ok_or_else(|| {
            PageError::Error(format!(
                "island {name:?} is not registered; register it on the \
                 frontend builder before placing it"
            ))
        })?;
        self.place(island, props, Some(trigger), fallback)
    }

    fn place(
        &self,
        island: &crate::island::Island,
        props: &Value,
        trigger: Option<Trigger>,
        fallback: Html,
    ) -> Result<Html, PageError> {
        // The declared trigger is the default; `island` passes None.
        let trigger = trigger.unwrap_or_else(|| island.declared_trigger());
        let (html, used) = island.render(props, &trigger, fallback)?;
        if used {
            let mut used_islands = self.used_islands.borrow_mut();
            if !used_islands.iter().any(|name| name == island.name()) {
                used_islands.push(island.name().to_string());
            }
        }
        Ok(html)
    }
}
