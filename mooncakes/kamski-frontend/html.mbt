///|
/// Html values (SPEC F-07). A component is a plain function from
/// props to Html. Text is escaped by default, attribute values are
/// always escaped, and raw markup enters only through raw_trusted,
/// whose name states the caller's obligation: the caller asserts the
/// markup is safe HTML. Element and attribute declarations are
/// checked when built.
pub(all) enum AttrValue {
  AttrText(String)
  AttrBool(Bool)
}

///|
pub(all) struct Attr {
  name : String
  value : AttrValue
}

///|
pub fn attr(name : String, value : String) -> Attr {
  { name: name.to_lower(), value: AttrText(value), }
}

///|
pub fn bool_attr(name : String, value : Bool) -> Attr {
  { name: name.to_lower(), value: AttrBool(value), }
}

///|
pub enum Html {
  TextNode(String)
  RawTrusted(String)
  Element(String, Array[Attr], Array[Html])
  Fragment(Array[Html])
  IslandMarker(String, String, Array[Html], String?)
}

///|
pub fn text(value : String) -> Html {
  TextNode(value)
}

///|
/// Inserts markup verbatim. The caller asserts this is safe HTML;
/// untrusted text belongs in text(), which escapes.
pub fn raw_trusted(markup : String) -> Html {
  RawTrusted(markup)
}

///|
pub fn fragment(children : Array[Html]) -> Html {
  Fragment(children.copy())
}

///|
fn void_elements() -> Array[String] {
  [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
  ]
}

///|
fn valid_tag_name(tag : String) -> Bool {
  let chars = tag.to_array()
  !chars.is_empty() &&
  chars[0].is_ascii_lowercase() &&
  chars.all(fn(c) {
    c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'
  })
}

///|
fn valid_attr_name(name : String) -> Bool {
  let chars = name.to_array()
  !chars.is_empty() &&
  (chars[0].is_ascii_lowercase() || chars[0] == '_') &&
  chars.all(fn(c) {
    c.is_ascii_lowercase() ||
    c.is_ascii_digit() ||
    c == '-' ||
    c == '_' ||
    c == ':' ||
    c == '.'
  })
}

///|
/// Builds an element, checking the declaration: tag shape, attribute
/// names, duplicate attributes, and void elements taking no
/// children.
pub fn el(
  tag : String,
  attrs~ : Array[Attr] = [],
  children~ : Array[Html] = [],
) -> Result[Html, @validation.DeclarationError] {
  let tag = tag.to_lower()
  if !valid_tag_name(tag) {
    return Err(
      decl_error(
        "invalid_html",
        "element \{tag}",
        "tag \{tag} is not a valid element name",
        "use a lowercase element name like div or my-widget",
      ),
    )
  }
  let seen : Array[String] = []
  for attribute in attrs {
    if !valid_attr_name(attribute.name) {
      return Err(
        decl_error(
          "invalid_html",
          "element \{tag}",
          "attribute \{attribute.name} is not a valid attribute name",
          "use an attribute name like class, data-id, or aria-label",
        ),
      )
    }
    if seen.contains(attribute.name) {
      return Err(
        decl_error(
          "invalid_html",
          "element \{tag}",
          "attribute \{attribute.name} is declared twice",
          "declare each attribute once",
        ),
      )
    }
    seen.push(attribute.name)
    match attribute.value {
      AttrText(value) =>
        if value.any(fn(c) { c.is_control() && c != '\t' && c != '\n' }) {
          return Err(
            decl_error(
              "invalid_html",
              "element \{tag}",
              "attribute \{attribute.name} contains a control character",
              "remove control characters from attribute values",
            ),
          )
        }
      AttrBool(_) => ()
    }
  }
  if void_elements().contains(tag) && !children.is_empty() {
    return Err(
      decl_error(
        "invalid_html",
        "element \{tag}",
        "\{tag} is a void element and cannot have children",
        "move the children outside the \{tag} element",
      ),
    )
  }
  Ok(Element(tag, attrs.copy(), children.copy()))
}

///|
/// Renders Html to a string. Island markers render their fallback,
/// marker attributes, and props script; the nonce, when the dispatch
/// minted one, lands on script elements the framework emits.
pub fn render_html(html : Html) -> String {
  render_html_with_nonce(html, None)
}

///|
fn render_html_with_nonce(html : Html, nonce : String?) -> String {
  match html {
    TextNode(value) => escape_text(value)
    RawTrusted(markup) => markup
    Fragment(children) =>
      children
        .map(fn(child) { render_html_with_nonce(child, nonce) })
        .join("")
    Element(tag, attrs, children) => {
      let rendered_attrs = attrs
        .filter_map(fn(attribute) {
          match attribute.value {
            AttrText(value) =>
              Some(
                " " + attribute.name + "=\"" + escape_attr(value) + "\"",
              )
            AttrBool(true) => Some(" " + attribute.name)
            AttrBool(false) => None
          }
        })
        .join("")
      if void_elements().contains(tag) {
        "<" + tag + rendered_attrs + ">"
      } else {
        "<" +
        tag +
        rendered_attrs +
        ">" +
        children
          .map(fn(child) { render_html_with_nonce(child, nonce) })
          .join("") +
        "</" +
        tag +
        ">"
      }
    }
    IslandMarker(name, trigger, fallback, props) => {
      let fallback_html = fallback
        .map(fn(child) { render_html_with_nonce(child, nonce) })
        .join("")
      match props {
        None => fallback_html
        Some(encoded) => {
          let nonce_attr = match nonce {
            Some(value) => " nonce=\"" + escape_attr(value) + "\""
            None => ""
          }
          "<div data-kamski-island=\"" +
          escape_attr(name) +
          "\" data-kamski-trigger=\"" +
          escape_attr(trigger) +
          "\">" +
          fallback_html +
          "</div><script type=\"application/json\" data-kamski-island-props=\"" +
          escape_attr(name) +
          "\"" +
          nonce_attr +
          ">" +
          encoded +
          "</script>"
        }
      }
    }
  }
}

///|
/// Island names used in an Html tree, in first-use order, so the
/// document can emit exactly their asset scripts.
fn island_names(html : Html) -> Array[String] {
  let names : Array[String] = []
  fn walk(node : Html, names : Array[String]) -> Unit {
    match node {
      IslandMarker(name, _, fallback, props) => {
        if props is Some(_) && !names.contains(name) {
          names.push(name)
        }
        for child in fallback {
          walk(child, names)
        }
      }
      Element(_, _, children) =>
        for child in children {
          walk(child, names)
        }
      Fragment(children) =>
        for child in children {
          walk(child, names)
        }
      _ => ()
    }
  }
  walk(html, names)
  names
}
