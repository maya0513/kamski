///|
/// The simple format: {name} substitution only. Braces that do not
/// form a placeholder are literal text, and ICU syntax inside is
/// never interpreted (SPEC I-03).
fn parse_simple_message(text : String) -> Array[MessagePart] {
  let chars = text.to_array()
  let parts : Array[MessagePart] = []
  let mut literal : Array[Char] = []
  let mut i = 0
  while i < chars.length() {
    if chars[i] == '{' {
      let mut j = i + 1
      while j < chars.length() &&
            (
              chars[j].is_ascii_alphabetic() ||
              chars[j].is_ascii_digit() ||
              chars[j] == '_'
            ) {
        j += 1
      }
      if j > i + 1 && j < chars.length() && chars[j] == '}' {
        if !literal.is_empty() {
          parts.push(TextPart(String::from_array(literal[:])))
          literal = []
        }
        parts.push(ArgPart(String::from_array(chars[i + 1:j])))
        i = j + 1
        continue
      }
    }
    literal.push(chars[i])
    i += 1
  }
  if !literal.is_empty() {
    parts.push(TextPart(String::from_array(literal[:])))
  }
  parts
}

///|
/// Placeholder names and kinds, in first-use order. The same name
/// with two kinds in one message is a declaration error, because no
/// single argument value could satisfy both.
fn placeholder_kinds(
  parts : Array[MessagePart],
  location : String,
) -> Result[Array[(String, String)], @validation.DeclarationError] {
  let kinds : Array[(String, String)] = []
  fn record(
    kinds : Array[(String, String)],
    name : String,
    kind : String,
    location : String,
  ) -> Result[Unit, @validation.DeclarationError] {
    match find_in(kinds, fn(entry) { entry.0 == name }) {
      Some(entry) =>
        if entry.1 == kind {
          Ok(())
        } else {
          Err(
            decl_error(
              "invalid_message",
              location,
              "placeholder \{name} is used as both \{entry.1} and \{kind}",
              "use one kind for \{name} in every locale",
            ),
          )
        }
      None => {
        kinds.push((name, kind))
        Ok(())
      }
    }
  }
  fn walk(
    parts : Array[MessagePart],
    kinds : Array[(String, String)],
    location : String,
  ) -> Result[Unit, @validation.DeclarationError] {
    for part in parts {
      let result = match part {
        TextPart(_) | PoundPart => Ok(())
        ArgPart(name) => record(kinds, name, "value", location)
        NumberPart(name, _) => record(kinds, name, "number", location)
        DatePart(name, _, _) => record(kinds, name, "date", location)
        PluralPart(name, _, options, ordinal) =>
          match
            record(
              kinds,
              name,
              if ordinal {
                "selectordinal"
              } else {
                "plural"
              },
              location,
            ) {
            Err(error) => Err(error)
            Ok(_) => {
              let mut failure : @validation.DeclarationError? = None
              for (_, branch) in options {
                match walk(branch, kinds, location) {
                  Err(error) => failure = Some(error)
                  Ok(_) => ()
                }
              }
              match failure {
                Some(error) => Err(error)
                None => Ok(())
              }
            }
          }
        SelectPart(name, options) =>
          match record(kinds, name, "select", location) {
            Err(error) => Err(error)
            Ok(_) => {
              let mut failure : @validation.DeclarationError? = None
              for (_, branch) in options {
                match walk(branch, kinds, location) {
                  Err(error) => failure = Some(error)
                  Ok(_) => ()
                }
              }
              match failure {
                Some(error) => Err(error)
                None => Ok(())
              }
            }
          }
      }
      match result {
        Err(error) => return Err(error)
        Ok(_) => ()
      }
    }
    Ok(())
  }
  match walk(parts, kinds, location) {
    Err(error) => Err(error)
    Ok(_) => Ok(kinds)
  }
}
