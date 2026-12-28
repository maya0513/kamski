/// Requirements and capabilities (SPEC C-03, C-04). A capability is
/// identified by kind plus providing instance: a requirement that
/// needs the session of one manager must not be wired to the CSRF or
/// role requirement of another. That wiring is checked at declaration
/// time, and "no provider", "provider comes later", and "instance
/// mismatch" are reported as distinct error kinds.
///
/// Core owns the declaration, the check, and the resolved-value
/// container. Executing resolution (which may be async) belongs to
/// the backend dispatch that owns the handler context.

///|
/// Identity of one providing instance, for example one session
/// manager. Each `Instance::new()` is distinct from every other.
#derive(Eq, Debug)
pub struct Instance {
  id : Int32
}

///|
let instance_counter : Ref[Int32] = { val: 0, }

///|
pub fn Instance::new() -> Instance {
  instance_counter.val += 1
  { id: instance_counter.val, }
}

///|
/// A capability a requirement provides. `instance` is None when the
/// provider has no instance identity; such a provider answers
/// any-instance requirements only (SPEC C-04).
pub(all) struct Capability {
  kind : String
  instance : Instance?
}

///|
pub fn Capability::of(kind : String, instance : Instance) -> Capability {
  { kind, instance: Some(instance), }
}

///|
pub fn Capability::anonymous(kind : String) -> Capability {
  { kind, instance: None, }
}

///|
/// A capability a requirement needs from an earlier requirement:
/// either a specific instance, or any instance of the kind.
#derive(Eq, Debug)
pub(all) enum CapabilityRequirement {
  Specific(String, Instance)
  AnyInstance(String)
}

///|
pub fn CapabilityRequirement::kind(self : CapabilityRequirement) -> String {
  match self {
    Specific(kind, _) | AnyInstance(kind) => kind
  }
}

///|
/// One requirement declaration: a name, what it provides, and what
/// it requires from earlier requirements.
pub(all) struct Requirement {
  name : String
  provides : Array[Capability]
  requires : Array[CapabilityRequirement]
}

///|
pub fn Requirement::new(
  name~ : String,
  provides~ : Array[Capability] = [],
  requires~ : Array[CapabilityRequirement] = [],
) -> Requirement {
  { name, provides: provides.copy(), requires: requires.copy(), }
}

///|
/// Declaration-time check of a requirement list (SPEC C-04): names
/// non-empty and unique, no capability kind provided twice, no
/// self-dependency, and every requirement satisfied by an earlier
/// provider with matching instance identity.
pub fn check_requirements(
  requirements : Array[Requirement],
) -> Result[Unit, @validation.DeclarationError] {
  let location = "requirement list"
  let names : Array[String] = []
  for requirement in requirements {
    if requirement.name.is_empty() {
      return Err(
        decl_error(
          "empty_requirement_name", location, "a requirement has an empty name",
          "give every requirement a non-empty name",
        ),
      )
    }
    if names.contains(requirement.name) {
      return Err(
        decl_error(
          "duplicate_requirement_name",
          location,
          "requirement name \{requirement.name} is declared more than once",
          "give each requirement a distinct name",
        ),
      )
    }
    names.push(requirement.name)
  }
  for i, requirement in requirements {
    for provided in requirement.provides {
      for j, other in requirements {
        if i != j {
          for other_provided in other.provides {
            if other_provided.kind == provided.kind {
              return Err(
                decl_error(
                  "duplicate_capability",
                  location,
                  "capability \{provided.kind} is provided by both " +
                  "\{requirement.name} and \{other.name}",
                  "provide each capability kind from one requirement",
                ),
              )
            }
          }
        }
      }
    }
  }
  for i, requirement in requirements {
    for needed in requirement.requires {
      let kind = needed.kind()
      let mut provider_index : Int32? = None
      let mut provider : Capability? = None
      for j, other in requirements {
        for provided in other.provides {
          if provided.kind == kind {
            provider_index = Some(j)
            provider = Some(provided)
          }
        }
      }
      match provider_index {
        None =>
          return Err(
            decl_error(
              "missing_capability",
              location,
              "requirement \{requirement.name} requires capability " +
              "\{kind}, but no requirement provides it",
              "add the requirement that provides \{kind} before " +
              "\{requirement.name}",
            ),
          )
        Some(j) if j == i =>
          return Err(
            decl_error(
              "self_dependency",
              location,
              "requirement \{requirement.name} requires capability " +
              "\{kind} that it provides itself",
              "split the requirement or drop the self-dependency",
            ),
          )
        Some(j) if j > i =>
          return Err(
            decl_error(
              "capability_order",
              location,
              "requirement \{requirement.name} requires capability " +
              "\{kind}, but its provider comes later in the list",
              "move the provider of \{kind} before \{requirement.name}",
            ),
          )
        Some(_) =>
          match needed {
            AnyInstance(_) => ()
            Specific(_, instance) =>
              match provider {
                Some({ instance: Some(provided_instance), .. }) if provided_instance ==
                  instance => ()
                _ =>
                  return Err(
                    decl_error(
                      "instance_mismatch",
                      location,
                      "requirement \{requirement.name} requires capability " +
                      "\{kind} from a specific instance, but the provider " +
                      "is a different instance or has no instance identity",
                      "wire \{requirement.name} to the same instance that " +
                      "provides \{kind}",
                    ),
                  )
              }
          }
      }
    }
  }
  Ok(())
}

///|
/// Resolved requirement values, in declaration order. Later
/// requirements and the handler read earlier values by name, by
/// capability kind, or by position; all three return the same value
/// (SPEC C-03).
pub struct Resolved[T] {
  entries : Array[(Requirement, T)]
}

///|
pub fn[T] Resolved::new(
  entries : Array[(Requirement, T)],
) -> Result[Resolved[T], @validation.DeclarationError] {
  check_requirements(entries.map(fn(entry) { entry.0 })).map(fn(_) {
    { entries: entries.copy(), }
  })
}

///|
pub fn[T] Resolved::length(self : Resolved[T]) -> Int32 {
  self.entries.length()
}

///|
pub fn[T] Resolved::get_by_name(self : Resolved[T], name : String) -> T? {
  for (requirement, value) in self.entries {
    if requirement.name == name {
      return Some(value)
    }
  }
  None
}

///|
pub fn[T] Resolved::get_by_capability(self : Resolved[T], kind : String) -> T? {
  for (requirement, value) in self.entries {
    for provided in requirement.provides {
      if provided.kind == kind {
        return Some(value)
      }
    }
  }
  None
}

///|
pub fn[T] Resolved::get_at(self : Resolved[T], index : Int32) -> T? {
  if index < 0 || index >= self.entries.length() {
    None
  } else {
    Some(self.entries[index].1)
  }
}
