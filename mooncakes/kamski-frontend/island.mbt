///|
/// Island declarations and markers (SPEC F-08). The server renders
/// fallback HTML, wraps it in a marker naming the island and its
/// trigger, and embeds props as a JSON script element beside it.
/// Trigger none is server-only: no marker payload and no asset tag.
/// Hydration itself is client-side and outside this package.
#derive(Eq, Debug)
pub(all) enum IslandTrigger {
  LoadTrigger
  VisibleTrigger
  IdleTrigger
  InteractionTrigger
  NoTrigger
}

///|
pub fn IslandTrigger::to_string(self : IslandTrigger) -> String {
  match self {
    LoadTrigger => "load"
    VisibleTrigger => "visible"
    IdleTrigger => "idle"
    InteractionTrigger => "interaction"
    NoTrigger => "none"
  }
}

///|
pub struct IslandDecl {
  name : String
  trigger : IslandTrigger
  asset : String?
  props_schema : @validation.Schema?
}

///|
/// Declares an island. A hydrating trigger needs its client asset
/// path; trigger none must not declare one, because no asset tag is
/// ever emitted for it.
pub fn island_decl(
  name~ : String,
  trigger~ : IslandTrigger,
  asset~ : String? = None,
  props_schema~ : @validation.Schema? = None,
) -> Result[IslandDecl, @validation.DeclarationError] {
  if !is_slug(name) {
    return Err(
      decl_error(
        "invalid_island",
        "island \{name}",
        "island name \{name} is not a slug",
        "name the island with lowercase words joined by hyphens",
      ),
    )
  }
  match (trigger, asset) {
    (NoTrigger, Some(_)) =>
      Err(
        decl_error(
          "invalid_island",
          "island \{name}",
          "trigger none is server-only, so an asset declaration would be inert",
          "remove the asset or declare a hydrating trigger",
        ),
      )
    (NoTrigger, None) => Ok({ name, trigger, asset, props_schema, })
    (_, None) =>
      Err(
        decl_error(
          "invalid_island",
          "island \{name}",
          "a hydrating island needs its client asset path",
          "declare asset as the script path that hydrates this island",
        ),
      )
    (_, Some(path)) =>
      if !path.has_prefix("/") ||
        path.has_prefix("//") ||
        path.any(fn(c) { c.is_control() || c == ' ' }) {
        Err(
          decl_error(
            "invalid_island",
            "island \{name}",
            "asset \{path} is not an absolute path",
            "declare the asset as an absolute path like /assets/islands/counter.js",
          ),
        )
      } else {
        Ok({ name, trigger, asset, props_schema, })
      }
  }
}

///|
pub fn IslandDecl::name(self : IslandDecl) -> String {
  self.name
}

///|
/// The declared island set a render can draw from. Rendering an
/// undeclared island, or props that fail the declared schema, is a
/// render failure naming the island (F-18).
pub struct IslandSet {
  islands : Array[IslandDecl]
}

///|
pub fn island_set(
  islands : Array[IslandDecl],
) -> Result[IslandSet, @validation.DeclarationError] {
  let seen : Array[String] = []
  for island in islands {
    if seen.contains(island.name) {
      return Err(
        decl_error(
          "invalid_island",
          "island \{island.name}",
          "island \{island.name} is declared twice",
          "declare each island once",
        ),
      )
    }
    seen.push(island.name)
  }
  Ok({ islands: islands.copy(), })
}

///|
pub fn IslandSet::get(self : IslandSet, name : String) -> IslandDecl? {
  find_in(self.islands, fn(island) { island.name == name })
}

///|
/// Renders one island: fallback children wrapped in the marker, with
/// serialized props beside them. Props are validated against the
/// declared schema when there is one; the validated (stripped) value
/// is what crosses.
pub fn IslandSet::render(
  self : IslandSet,
  name : String,
  fallback~ : Html,
  props~ : Value = VNull,
) -> Result[Html, @validation.DeclarationError] {
  let island = match self.get(name) {
    Some(island) => island
    None =>
      return Err(
        decl_error(
          "unknown_island",
          "island \{name}",
          "island \{name} is not declared",
          "declare the island in the frontend registry",
        ),
      )
  }
  if island.trigger == NoTrigger {
    return Ok(IslandMarker(name, "none", [fallback], None))
  }
  let props = match island.props_schema {
    Some(schema) => {
      let json = match value_to_json(props) {
        Ok(json) => json
        Err(error) => return Err(error)
      }
      match schema.validate(json) {
        Ok(validated) => value_from_json(validated)
        Err(issues) => {
          let codes = issues.map(fn(issue) { issue.code }).join(", ")
          return Err(
            decl_error(
              "invalid_island_props",
              "island \{name}",
              "props fail the declared schema: \{codes}",
              "pass props matching the island declaration",
            ),
          )
        }
      }
    }
    None => props
  }
  match encode_value(props) {
    Ok(encoded) =>
      Ok(
        IslandMarker(
          name,
          island.trigger.to_string(),
          [fallback],
          Some(encoded),
        ),
      )
    Err(error) => Err(error)
  }
}

///|
/// Asset script tags for the islands an Html tree used, in first-use
/// order. An island in the tree that the set does not declare is a
/// render failure.
fn island_asset_tags(
  islands : IslandSet,
  html : Html,
  nonce : String?,
) -> Result[String, @validation.DeclarationError] {
  let tags : Array[String] = []
  for name in island_names(html) {
    match islands.get(name) {
      Some(island) =>
        match island.asset {
          Some(asset) => {
            let nonce_attr = match nonce {
              Some(value) => " nonce=\"" + escape_attr(value) + "\""
              None => ""
            }
            tags.push(
              "<script src=\"" +
              escape_attr(asset) +
              "\" data-kamski-island-asset=\"" +
              escape_attr(name) +
              "\"" +
              nonce_attr +
              " defer></script>",
            )
          }
          None => ()
        }
      None =>
        return Err(
          decl_error(
            "unknown_island",
            "island \{name}",
            "island \{name} is not declared",
            "declare the island in the frontend registry",
          ),
        )
    }
  }
  Ok(tags.join(""))
}
