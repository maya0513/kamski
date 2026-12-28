use kamski_core::{
    Capability, Prior, Request, Requirement, Resolved, ResolvedValue, Response,
    check_requirement_dependencies,
};
use kamski_validation::Value;
use serde_json::json;

struct Stub {
    name: &'static str,
    provides: Vec<Capability>,
    requires: Vec<Capability>,
}

impl Stub {
    fn new(name: &'static str) -> Stub {
        Stub {
            name,
            provides: Vec::new(),
            requires: Vec::new(),
        }
    }

    fn provides(mut self, capability: Capability) -> Stub {
        self.provides.push(capability);
        self
    }

    fn requires(mut self, capability: Capability) -> Stub {
        self.requires.push(capability);
        self
    }

    fn boxed(self) -> Box<dyn Requirement> {
        Box::new(self)
    }
}

impl Requirement for Stub {
    fn name(&self) -> &str {
        self.name
    }

    fn provides(&self) -> &[Capability] {
        &self.provides
    }

    fn requires(&self) -> &[Capability] {
        &self.requires
    }

    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!(self.name))
    }
}

fn check(requirements: Vec<Box<dyn Requirement>>) -> Result<(), String> {
    check_requirement_dependencies("endpoint POST /x", &requirements)
        .map_err(|error| error.to_string())
}

#[test]
fn capability_instance_zero_in_a_requirement_means_any_instance() {
    assert!(Capability::any("session").is_satisfied_by(Capability::new("session", 7)));
    assert!(Capability::any("session").is_satisfied_by(Capability::new("session", 0)));
    assert!(Capability::new("session", 7).is_satisfied_by(Capability::new("session", 7)));
    assert!(!Capability::new("session", 7).is_satisfied_by(Capability::new("session", 8)));
    // A provider with no instance identity does not satisfy a
    // requirement naming a specific instance.
    assert!(!Capability::new("session", 7).is_satisfied_by(Capability::new("session", 0)));
    assert!(!Capability::any("session").is_satisfied_by(Capability::new("csrf", 7)));
}

#[test]
fn prior_and_resolved_look_up_by_name_capability_and_position() {
    let resolved = Resolved::new(vec![
        ResolvedValue::new(
            "session",
            vec![Capability::new("session", 7)],
            json!({ "id": "s1" }),
        ),
        ResolvedValue::new("csrf", vec![Capability::new("csrf", 7)], json!(true)),
    ]);
    assert_eq!(resolved.get("session"), Some(&json!({ "id": "s1" })));
    assert_eq!(resolved.get("missing"), None);
    assert_eq!(
        resolved.get_capability(Capability::new("session", 7)),
        Some(&json!({ "id": "s1" }))
    );
    assert_eq!(resolved.get_capability(Capability::new("session", 8)), None);
    assert_eq!(resolved[0], json!({ "id": "s1" }));
    assert_eq!(resolved.at(1), Some(&json!(true)));
    assert_eq!(resolved.at(2), None);
    assert_eq!(resolved.len(), 2);
    assert!(!resolved.is_empty());

    let prior = resolved.prior();
    assert_eq!(prior.get("csrf"), Some(&json!(true)));
    assert_eq!(
        prior.get_capability(Capability::any("session")),
        Some(&json!({ "id": "s1" }))
    );
    assert_eq!(prior.len(), 2);

    let empty = Prior::empty();
    assert!(empty.is_empty());
    assert_eq!(empty.get("session"), None);
}

#[test]
fn satisfied_dependencies_and_distinct_instances_are_accepted() {
    // Declaration order satisfies the dependency (vector 2.4).
    check(vec![
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .provides(Capability::new("csrf", 7))
            .boxed(),
    ])
    .unwrap();

    // An any-instance requirement is satisfied by any provider.
    check(vec![
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("audit")
            .requires(Capability::any("session"))
            .boxed(),
    ])
    .unwrap();

    // The same capability name from two distinct instances is not a
    // duplicate provision; a specific requirement picks its instance.
    check(vec![
        Stub::new("user-session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("admin-session")
            .provides(Capability::new("session", 8))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 8))
            .boxed(),
    ])
    .unwrap();

    // No provides/requires at all is the default and always passes.
    check(vec![Stub::new("plain").boxed()]).unwrap();
}

#[test]
fn missing_dependency_is_a_declaration_error() {
    let error = check(vec![
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.starts_with("endpoint POST /x:"), "{error}");
    assert!(error.contains("\"csrf\" requires"), "{error}");
    assert!(error.contains("no requirement declared"), "{error}");
    assert!(error.contains("add a requirement"), "{error}");
}

#[test]
fn reversed_dependency_order_is_a_declaration_error() {
    let error = check(vec![
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("declared after it"), "{error}");
    assert!(
        error.contains("move \"session\" before \"csrf\""),
        "{error}"
    );
}

#[test]
fn instance_mismatch_is_distinguished_from_missing_and_reversed() {
    // A provider exists and is earlier, but for another instance.
    let error = check(vec![
        Stub::new("session")
            .provides(Capability::new("session", 8))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("instance 7"), "{error}");
    assert!(
        error.contains("no declared requirement provides that instance"),
        "{error}"
    );
    assert!(error.contains("\"session\" provides"), "{error}");
    assert!(error.contains("instance 8"), "{error}");
    assert!(error.contains("same instance"), "{error}");

    // A provider with no instance identity also mismatches a specific
    // instance requirement.
    let error = check(vec![
        Stub::new("session")
            .provides(Capability::new("session", 0))
            .boxed(),
        Stub::new("csrf")
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("no instance"), "{error}");
}

#[test]
fn duplicate_provision_and_duplicate_name_are_declaration_errors() {
    let error = check(vec![
        Stub::new("user-session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("admin-session")
            .provides(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("both provide"), "{error}");
    assert!(error.contains("keep one provider"), "{error}");

    let error = check(vec![
        Stub::new("session")
            .provides(Capability::new("session", 7))
            .boxed(),
        Stub::new("session")
            .provides(Capability::new("session", 8))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("both named \"session\""), "{error}");
}

#[test]
fn self_dependency_is_a_declaration_error() {
    let error = check(vec![
        Stub::new("loop")
            .provides(Capability::new("session", 7))
            .requires(Capability::new("session", 7))
            .boxed(),
    ])
    .unwrap_err();
    assert!(error.contains("provides itself"), "{error}");
}

#[test]
fn requirement_contract_types_are_send_and_sync() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<Box<dyn Requirement>>();
    assert_send_sync::<Capability>();
    assert_send_sync::<Resolved>();
    assert_send_sync::<ResolvedValue>();
    assert_send_sync::<Prior<'static>>();
}
