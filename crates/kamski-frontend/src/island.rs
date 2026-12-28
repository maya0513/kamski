//! Islands: server-side markers plus serialized props (spec F-08).
//!
//! The server renders the fallback HTML, wraps it in a marker element
//! naming the island and its trigger, and embeds the props as a JSON
//! script element next to it. Hydration itself is client scope. A
//! `Trigger::None` island is server-only: no props payload and no
//! asset tags are emitted for it. Fallback children are static content
//! in the marker element; they are never passed as props.

use crate::ctx::PageError;
use crate::declaration_error;
use crate::html::{Element, Html};
use crate::serializer::encode_value;
use crate::validate_asset_src;
use kamski_core::{DeclarationError, Value};
use kamski_validation::Schema;

/// When the client should hydrate the island. The server only records
/// the declaration in the marker.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Trigger {
    Load,
    Idle,
    Visible,
    Interaction,
    Media(String),
    /// Server-only rendering; no payload, no assets.
    None,
}

impl Trigger {
    pub fn as_str(&self) -> &'static str {
        match self {
            Trigger::Load => "load",
            Trigger::Idle => "idle",
            Trigger::Visible => "visible",
            Trigger::Interaction => "interaction",
            Trigger::Media(_) => "media",
            Trigger::None => "none",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Island {
    name: String,
    trigger: Trigger,
    props_schema: Option<Schema>,
    script: Option<String>,
    style: Option<String>,
}

fn valid_island_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() => {}
        _ => return false,
    }
    name.chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_'))
}

impl Island {
    pub fn new(name: &str) -> Island {
        Island {
            name: name.to_string(),
            trigger: Trigger::Visible,
            props_schema: None,
            script: None,
            style: None,
        }
    }

    pub fn trigger(mut self, trigger: Trigger) -> Island {
        self.trigger = trigger;
        self
    }

    /// Props are validated against this schema at render time; a
    /// mismatch fails the page render instead of shipping bad props.
    pub fn props_schema(mut self, schema: Schema) -> Island {
        self.props_schema = Some(schema);
        self
    }

    pub fn script(mut self, src: &str) -> Island {
        self.script = Some(src.to_string());
        self
    }

    pub fn style(mut self, href: &str) -> Island {
        self.style = Some(href.to_string());
        self
    }

    pub(crate) fn declared_trigger(&self) -> Trigger {
        self.trigger.clone()
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn script_src(&self) -> Option<&str> {
        self.script.as_deref()
    }

    pub(crate) fn style_href(&self) -> Option<&str> {
        self.style.as_deref()
    }

    pub(crate) fn validate(&self) -> Result<(), DeclarationError> {
        if !valid_island_name(&self.name) {
            return Err(declaration_error(format!(
                "island name {:?} is invalid; use lowercase letters, \
                 digits, '-' or '_' starting with a letter",
                self.name
            )));
        }
        if let Trigger::Media(query) = &self.trigger
            && (query.trim().is_empty()
                || query
                    .chars()
                    .any(|c| c.is_control() || matches!(c, '<' | '>' | '"')))
        {
            return Err(declaration_error(format!(
                "island {:?} media trigger {query:?} is invalid; declare \
                 a media query like \"(min-width: 40rem)\"",
                self.name
            )));
        }
        match &self.script {
            Some(src) => validate_asset_src(&format!("island {:?} script", self.name), src)?,
            None if self.trigger != Trigger::None => {
                return Err(declaration_error(format!(
                    "island {:?} declares trigger {:?} but no script; add \
                     .script(src) or declare Trigger::None for a \
                     server-only island",
                    self.name,
                    self.trigger.as_str()
                )));
            }
            None => {}
        }
        if let Some(href) = &self.style {
            validate_asset_src(&format!("island {:?} style", self.name), href)?;
        }
        Ok(())
    }

    /// Render the marker, fallback, and props payload. Returns the
    /// HTML and whether the island counts as used (asset injection).
    pub(crate) fn render(
        &self,
        props: &Value,
        trigger: &Trigger,
        fallback: Html,
    ) -> Result<(Html, bool), PageError> {
        let props = match &self.props_schema {
            Some(schema) => schema.validate(props).map_err(|issues| {
                PageError::Error(format!(
                    "island {:?} props failed validation: {}",
                    self.name,
                    issues
                        .iter()
                        .map(|issue| issue.message.clone())
                        .collect::<Vec<_>>()
                        .join("; ")
                ))
            })?,
            None => props.clone(),
        };
        let mut marker = Element::new("div")
            .attr("data-kamski-island", self.name.clone())
            .attr("data-kamski-trigger", trigger.as_str());
        if let Trigger::Media(query) = trigger {
            marker = marker.attr("data-kamski-media", query.clone());
        }
        let marker = marker
            .child(fallback)
            .build()
            .map_err(|e| PageError::Error(e.0))?;
        if *trigger == Trigger::None {
            return Ok((marker, false));
        }
        if self.script.is_none() {
            return Err(PageError::Error(format!(
                "island {:?} used with trigger {:?} but declares no script",
                self.name,
                trigger.as_str()
            )));
        }
        let json = encode_value(&props).map_err(|e| PageError::Error(e.0))?;
        let payload = Element::new("script")
            .attr("type", "application/json")
            .attr("data-kamski-island-props", self.name.clone())
            .child(Html::raw_trusted(json))
            .build()
            .map_err(|e| PageError::Error(e.0))?;
        Ok((Html::concat([marker, payload]), true))
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct IslandRegistry {
    islands: Vec<Island>,
}

impl IslandRegistry {
    pub(crate) fn new(islands: Vec<Island>) -> IslandRegistry {
        IslandRegistry { islands }
    }

    pub(crate) fn get(&self, name: &str) -> Option<&Island> {
        self.islands.iter().find(|island| island.name == name)
    }
}
