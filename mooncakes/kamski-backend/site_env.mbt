/// Site, environment, and deferred binding (B-34, B-35). Deferred
/// values bind from an explicit enumeration; there is no global
/// registry, and an unbound value fails closed instead of reading
/// as an empty one.

///|
pub(all) struct SiteDecl {
  origin : @core.SiteOrigin?
  override_env : String?
}

///|
pub fn site_decl(
  origin~ : @core.SiteOrigin? = None,
  override_env~ : String? = None,
) -> SiteDecl {
  { origin, override_env, }
}

///|
/// Resolves the effective origin for one environment. The override
/// wins when set; the declared site stands otherwise. Sitemap and
/// canonical URLs keep the declared origin, which the caller still
/// holds (B-34).
pub fn SiteDecl::resolve(
  self : SiteDecl,
  env : Array[(String, String)],
) -> Result[@core.SiteOrigin?, @validation.DeclarationError] {
  let override = match self.override_env {
    Some(name) =>
      match find_in(env, fn(entry) { entry.0 == name }) {
        Some((_, value)) => Some(value)
        None => None
      }
    None => None
  }
  @core.resolve_site_origin(self.origin, override)
}

///|
/// Absolute URL from a resolved site. No site is an error, never a
/// fabricated relative URL (B-34).
pub fn absolute_url(
  site : @core.SiteOrigin?,
  path : String,
) -> Result[String, @validation.DeclarationError] {
  @core.absolute_site_url(site, path)
}

///|
pub(all) enum EnvKind {
  EnvString
  EnvInt
  EnvBool
}

///|
pub(all) struct EnvVarDecl {
  name : String
  kind : EnvKind
  required : Bool
  default_value : String?
}

///|
pub fn env_var(
  name : String,
  kind~ : EnvKind = EnvString,
  required~ : Bool = true,
  default_value~ : String? = None,
) -> EnvVarDecl {
  { name, kind, required, default_value, }
}

///|
/// Typed environment resolution from declarations. Every problem is
/// listed; a missing required variable or an unparsable value is a
/// declaration error, not a default (B-35).
pub fn resolve_env(
  declarations : Array[EnvVarDecl],
  env : Array[(String, String)],
) -> Result[@json.Json, @validation.DeclarationError] {
  let problems : Array[String] = []
  let pairs : Array[(String, @json.Json)] = []
  let seen : Array[String] = []
  for declaration in declarations {
    if seen.contains(declaration.name) {
      problems.push("\{declaration.name} is declared twice")
      continue
    }
    seen.push(declaration.name)
    let raw = match find_in(env, fn(entry) { entry.0 == declaration.name }) {
      Some((_, value)) => Some(value)
      None => declaration.default_value
    }
    match raw {
      None =>
        if declaration.required {
          problems.push("\{declaration.name} is not set")
        }
      Some(value) =>
        match declaration.kind {
          EnvString => pairs.push((declaration.name, @json.Json::string(value)))
          EnvInt =>
            match parse_int64(value) {
              Some(number) =>
                pairs.push(
                  (declaration.name, @json.Json::number(number.to_double())),
                )
              None =>
                problems.push(
                  "\{declaration.name} value \{value} is not an integer",
                )
            }
          EnvBool =>
            match value {
              "true" =>
                pairs.push((declaration.name, @json.Json::boolean(true)))
              "false" =>
                pairs.push((declaration.name, @json.Json::boolean(false)))
              _ =>
                problems.push(
                  "\{declaration.name} value \{value} is not true or false",
                )
            }
        }
    }
  }
  if !problems.is_empty() {
    return Err(
      decl_error(
        "invalid_env",
        "environment",
        problems.join("; "),
        "set the declared environment variables to values of the declared kind",
      ),
    )
  }
  Ok(@validation.json_object(pairs))
}

///|
/// One deferred value to bind. The id identifies the value itself,
/// so enumerating the same value twice is caught (B-35).
pub(all) struct DeferredEntry {
  id : String
  name : String
  bind : (Array[(String, String)]) -> Result[Unit, @validation.DeclarationError]
}

///|
pub fn deferred_entry(
  id~ : String,
  name~ : String,
  bind~ : (Array[(String, String)]) -> Result[
    Unit,
    @validation.DeclarationError,
  ],
) -> DeferredEntry {
  { id, name, bind, }
}

///|
/// Binds deferred values from the environment in enumeration order.
/// An empty list or a duplicated value is a declaration error; a
/// failure names its index and earlier entries stay bound (B-35).
pub fn bind_deferred(
  entries : Array[DeferredEntry],
  env : Array[(String, String)],
) -> Result[Unit, @validation.DeclarationError] {
  if entries.is_empty() {
    return Err(
      decl_error(
        "invalid_deferred", "deferred binding", "the deferred list is empty", "enumerate the deferred values to bind, or drop the call",
      ),
    )
  }
  let seen : Array[String] = []
  for entry in entries {
    if seen.contains(entry.id) {
      return Err(
        decl_error(
          "invalid_deferred",
          "deferred binding",
          "deferred value \{entry.name} is enumerated twice",
          "enumerate each deferred value once",
        ),
      )
    }
    seen.push(entry.id)
  }
  for index, entry in entries {
    match (entry.bind)(env) {
      Ok(_) => ()
      Err(error) =>
        return Err(
          decl_error(
            error.kind,
            "deferred binding",
            "entry \{index} (\{entry.name}) failed to bind: \{error.cause}; earlier entries stay bound",
            error.fix,
          ),
        )
    }
  }
  Ok(())
}
