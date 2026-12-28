use std::ops::Index;

use kamski_validation::{DeclarationError, Value};

use crate::{Request, Response};

/// A capability one requirement provides and another may depend on.
///
/// `instance` identifies the providing instance (for example, one
/// `SessionManager`). In a *required* capability, instance `0` means
/// "any instance". A provider that declares instance `0` has no
/// instance identity, so it satisfies only an any-instance requirement,
/// never a requirement naming a specific instance.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Capability {
    pub name: &'static str,
    pub instance: u64,
}

impl Capability {
    pub const fn new(name: &'static str, instance: u64) -> Capability {
        Capability { name, instance }
    }

    /// A requirement on `name` that any providing instance satisfies.
    pub const fn any(name: &'static str) -> Capability {
        Capability { name, instance: 0 }
    }

    /// Whether a provider declaring `provided` satisfies this
    /// (required) capability.
    pub fn is_satisfied_by(self, provided: Capability) -> bool {
        self.name == provided.name && (self.instance == 0 || self.instance == provided.instance)
    }
}

fn describe_required(capability: Capability) -> String {
    if capability.instance == 0 {
        format!("capability {:?} (any instance)", capability.name)
    } else {
        format!(
            "capability {:?} (instance {})",
            capability.name, capability.instance
        )
    }
}

fn describe_provided(capability: Capability) -> String {
    if capability.instance == 0 {
        format!("capability {:?} (no instance)", capability.name)
    } else {
        format!(
            "capability {:?} (instance {})",
            capability.name, capability.instance
        )
    }
}

/// One requirement's success value, kept with the requirement name and
/// the capabilities it provides so later requirements and the handler
/// can look it up by name or by capability.
#[derive(Clone, Debug, PartialEq)]
pub struct ResolvedValue {
    pub name: String,
    pub provides: Vec<Capability>,
    pub value: Value,
}

impl ResolvedValue {
    pub fn new(
        name: impl Into<String>,
        provides: impl Into<Vec<Capability>>,
        value: Value,
    ) -> ResolvedValue {
        ResolvedValue {
            name: name.into(),
            provides: provides.into(),
            value,
        }
    }
}

fn lookup_name<'a>(entries: &'a [ResolvedValue], name: &str) -> Option<&'a Value> {
    entries
        .iter()
        .find(|entry| entry.name == name)
        .map(|entry| &entry.value)
}

fn lookup_capability(entries: &[ResolvedValue], required: Capability) -> Option<&Value> {
    entries
        .iter()
        .find(|entry| {
            entry
                .provides
                .iter()
                .any(|provided| required.is_satisfied_by(*provided))
        })
        .map(|entry| &entry.value)
}

/// The success values of the requirements resolved before the current
/// one, in declaration order. Look a dependency up by the capability it
/// was declared with, or by requirement name.
#[derive(Clone, Copy, Debug, Default)]
pub struct Prior<'a> {
    entries: &'a [ResolvedValue],
}

impl<'a> Prior<'a> {
    pub fn new(entries: &'a [ResolvedValue]) -> Prior<'a> {
        Prior { entries }
    }

    pub fn empty() -> Prior<'static> {
        Prior { entries: &[] }
    }

    pub fn get(&self, name: &str) -> Option<&'a Value> {
        lookup_name(self.entries, name)
    }

    pub fn get_capability(&self, required: Capability) -> Option<&'a Value> {
        lookup_capability(self.entries, required)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn iter(&self) -> impl Iterator<Item = &'a ResolvedValue> {
        self.entries.iter()
    }
}

/// Every requirement's success value, handed to the handler. Look a
/// value up by requirement name, by capability, or by declaration
/// position (`resolved[0]`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resolved {
    entries: Vec<ResolvedValue>,
}

impl Resolved {
    pub fn new(entries: Vec<ResolvedValue>) -> Resolved {
        Resolved { entries }
    }

    pub fn get(&self, name: &str) -> Option<&Value> {
        lookup_name(&self.entries, name)
    }

    pub fn get_capability(&self, required: Capability) -> Option<&Value> {
        lookup_capability(&self.entries, required)
    }

    pub fn at(&self, index: usize) -> Option<&Value> {
        self.entries.get(index).map(|entry| &entry.value)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn iter(&self) -> impl Iterator<Item = &ResolvedValue> {
        self.entries.iter()
    }

    /// The same values as a `Prior`, for resolving a further
    /// requirement against them.
    pub fn prior(&self) -> Prior<'_> {
        Prior::new(&self.entries)
    }
}

impl Index<usize> for Resolved {
    type Output = Value;

    fn index(&self, index: usize) -> &Value {
        &self.entries[index].value
    }
}

/// A named precondition resolved before the handler runs (auth, CSRF,
/// ...). Requirements resolve in declaration order; a requirement may
/// declare capabilities it `provides` and capabilities it `requires`
/// from earlier requirements, and reads their values through `prior`.
/// Returning `Err(response)` rejects the request with that response;
/// the handler is not called.
///
/// A requirement is retained by the router and resolved concurrently
/// from many threads, so it must be `Send + Sync`.
pub trait Requirement: Send + Sync {
    fn name(&self) -> &str;

    /// Capabilities this requirement makes available to later
    /// requirements. Empty by default.
    fn provides(&self) -> &[Capability] {
        &[]
    }

    /// Capabilities an earlier requirement must provide. Empty by
    /// default. Checked at declaration time by
    /// `check_requirement_dependencies`.
    fn requires(&self) -> &[Capability] {
        &[]
    }

    fn resolve(&self, req: &Request, prior: &Prior<'_>) -> Result<Value, Response>;
}

/// Check a requirement list at declaration time: names are non-empty
/// and distinct, no capability is provided twice, and every required
/// capability is provided by an earlier requirement. `location` names
/// the declaration (for example `endpoint POST /api/bookings`) and
/// prefixes every error, which states the place, the cause, and the
/// fix.
pub fn check_requirement_dependencies(
    location: &str,
    requirements: &[Box<dyn Requirement>],
) -> Result<(), DeclarationError> {
    let fail = |message: String| DeclarationError(format!("{location}: {message}"));

    for (index, requirement) in requirements.iter().enumerate() {
        let name = requirement.name();
        if name.is_empty() {
            return Err(fail(format!(
                "requirement {} has an empty name; give every requirement a non-empty \
                 name so its resolved value can be looked up by name",
                index + 1
            )));
        }
        if let Some(earlier) = requirements[..index].iter().position(|r| r.name() == name) {
            return Err(fail(format!(
                "requirements {} and {} are both named {name:?}; remove the duplicate \
                 or rename one, because resolved values are looked up by name and two \
                 values under one name would be ambiguous",
                earlier + 1,
                index + 1
            )));
        }
        for capability in requirement.provides().iter().chain(requirement.requires()) {
            if capability.name.is_empty() {
                return Err(fail(format!(
                    "requirement {name:?} declares a capability with an empty name; \
                     name the capability it provides or requires"
                )));
            }
        }
        check_duplicate_provision(location, requirements, index)?;
        for required in requirement.requires() {
            check_dependency(location, requirements, index, *required)?;
        }
    }
    Ok(())
}

fn check_duplicate_provision(
    location: &str,
    requirements: &[Box<dyn Requirement>],
    index: usize,
) -> Result<(), DeclarationError> {
    let requirement = &requirements[index];
    for (position, provided) in requirement.provides().iter().enumerate() {
        let duplicate_of_self = requirement.provides()[..position].contains(provided);
        let earlier_provider = requirements[..index]
            .iter()
            .find(|earlier| earlier.provides().contains(provided));
        if duplicate_of_self || earlier_provider.is_some() {
            let other = earlier_provider
                .map(|earlier| format!("requirement {:?}", earlier.name()))
                .unwrap_or_else(|| format!("requirement {:?} itself", requirement.name()));
            return Err(DeclarationError(format!(
                "{location}: {other} and requirement {:?} both provide {}; keep one \
                 provider for that capability, or give the providers distinct \
                 instance ids if they are genuinely different instances",
                requirement.name(),
                describe_provided(*provided)
            )));
        }
    }
    Ok(())
}

fn check_dependency(
    location: &str,
    requirements: &[Box<dyn Requirement>],
    index: usize,
    required: Capability,
) -> Result<(), DeclarationError> {
    let requirement = &requirements[index];
    let name = requirement.name();
    let satisfied_by = |candidate: &dyn Requirement| {
        candidate
            .provides()
            .iter()
            .any(|provided| required.is_satisfied_by(*provided))
    };
    if requirements[..index]
        .iter()
        .any(|candidate| satisfied_by(candidate.as_ref()))
    {
        return Ok(());
    }
    let fail = |message: String| DeclarationError(format!("{location}: {message}"));
    if satisfied_by(requirement.as_ref()) {
        return Err(fail(format!(
            "requirement {name:?} requires {} that it provides itself; depend on an \
             earlier requirement instead, or remove the self-dependency",
            describe_required(required)
        )));
    }
    if let Some(later) = requirements[index + 1..]
        .iter()
        .position(|candidate| satisfied_by(candidate.as_ref()))
    {
        let provider = &requirements[index + 1 + later];
        return Err(fail(format!(
            "requirement {name:?} requires {}, but the matching provider {:?} is \
             declared after it (requirement {}); move {:?} before {name:?} so \
             dependencies resolve in declaration order",
            describe_required(required),
            provider.name(),
            index + 2 + later,
            provider.name()
        )));
    }
    let same_name: Vec<String> = requirements
        .iter()
        .filter(|candidate| {
            candidate
                .provides()
                .iter()
                .any(|provided| provided.name == required.name)
        })
        .map(|candidate| {
            let instances: Vec<String> = candidate
                .provides()
                .iter()
                .filter(|provided| provided.name == required.name)
                .map(|provided| describe_provided(*provided))
                .collect();
            format!("{:?} provides {}", candidate.name(), instances.join(", "))
        })
        .collect();
    if !same_name.is_empty() {
        return Err(fail(format!(
            "requirement {name:?} requires {}, but no declared requirement provides \
             that instance ({}); build the dependent requirements from the same \
             instance, or require instance 0 if any instance is acceptable",
            describe_required(required),
            same_name.join("; ")
        )));
    }
    Err(fail(format!(
        "requirement {name:?} requires {}, but no requirement declared for this \
         endpoint provides it; add a requirement that provides {:?} before {name:?}, \
         or remove the dependency",
        describe_required(required),
        required.name
    )))
}
