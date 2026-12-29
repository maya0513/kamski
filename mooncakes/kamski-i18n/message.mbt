///|
/// ICU MessageFormat subset (SPEC I-03): simple substitution, number
/// styles, plural with offset and exact matches and `#`,
/// selectordinal, select, nesting, apostrophe quoting, and date/time
/// styles. A parse error names the reason; a type mismatch at render
/// time is an error, never a coerced guess. The simple format is a
/// separate declared mode and is never read as ICU.
priv enum MessagePart {
  TextPart(String)
  ArgPart(String)
  NumberPart(String, NumberStyle)
  DatePart(String, Bool, DateStyle)
  PluralPart(String, Double, Array[(PluralSelector, Array[MessagePart])], Bool)
  SelectPart(String, Array[(String, Array[MessagePart])])
  PoundPart
}

///|
priv enum PluralSelector {
  ExactSelector(Double)
  CategorySelector(String)
}

///|
priv struct MessageParser {
  chars : Array[Char]
  mut pos : Int32
  location : String
}

///|
fn MessageParser::error(
  self : MessageParser,
  cause : String,
) -> @validation.DeclarationError {
  decl_error(
    "invalid_message",
    self.location,
    "\{cause} (at character \{self.pos})",
    "write the message in the supported ICU subset: {name}, {name, number}, {name, plural, ...}, {name, select, ...}, {name, date}",
  )
}

///|
fn MessageParser::peek(self : MessageParser) -> Char? {
  if self.pos < self.chars.length() {
    Some(self.chars[self.pos])
  } else {
    None
  }
}

///|
fn MessageParser::skip_space(self : MessageParser) -> Unit {
  while self.pos < self.chars.length() && is_space(self.chars[self.pos]) {
    self.pos += 1
  }
}

///|
fn MessageParser::expect(
  self : MessageParser,
  wanted : Char,
) -> Result[Unit, @validation.DeclarationError] {
  self.skip_space()
  match self.peek() {
    Some(c) if c == wanted => {
      self.pos += 1
      Ok(())
    }
    _ => Err(self.error("expected '\{wanted}'"))
  }
}

///|
fn MessageParser::read_word(self : MessageParser) -> String {
  self.skip_space()
  let start = self.pos
  while self.pos < self.chars.length() {
    let c = self.chars[self.pos]
    if c.is_ascii_alphabetic() || c.is_ascii_digit() || c == '_' {
      self.pos += 1
    } else {
      break
    }
  }
  String::from_array(self.chars[start:self.pos])
}

///|
/// Reads literal text up to the next structural character, applying
/// ICU apostrophe quoting: '' is one apostrophe, and an apostrophe
/// before {, }, #, or | quotes until the next apostrophe.
fn MessageParser::read_text(
  self : MessageParser,
  in_plural : Bool,
) -> String {
  let out : Array[Char] = []
  while self.pos < self.chars.length() {
    let c = self.chars[self.pos]
    if c == '{' || c == '}' {
      break
    }
    if c == '#' && in_plural {
      break
    }
    if c == '\'' {
      let next = if self.pos + 1 < self.chars.length() {
        Some(self.chars[self.pos + 1])
      } else {
        None
      }
      match next {
        Some('\'') => {
          out.push('\'')
          self.pos += 2
        }
        Some(q) if q == '{' || q == '}' || q == '#' || q == '|' => {
          self.pos += 1
          while self.pos < self.chars.length() {
            let quoted = self.chars[self.pos]
            if quoted == '\'' {
              if self.pos + 1 < self.chars.length() &&
                self.chars[self.pos + 1] == '\'' {
                out.push('\'')
                self.pos += 2
              } else {
                self.pos += 1
                break
              }
            } else {
              out.push(quoted)
              self.pos += 1
            }
          }
        }
        _ => {
          out.push('\'')
          self.pos += 1
        }
      }
    } else {
      out.push(c)
      self.pos += 1
    }
  }
  String::from_array(out[:])
}

///|
fn MessageParser::parse_parts(
  self : MessageParser,
  nested : Bool,
  in_plural : Bool,
) -> Result[Array[MessagePart], @validation.DeclarationError] {
  let parts : Array[MessagePart] = []
  while self.pos < self.chars.length() {
    match self.peek() {
      Some('}') => {
        if nested {
          return Ok(parts)
        }
        return Err(self.error("unmatched '}'"))
      }
      Some('{') => {
        self.pos += 1
        match self.parse_argument() {
          Ok(part) => parts.push(part)
          Err(error) => return Err(error)
        }
      }
      Some('#') if in_plural => {
        self.pos += 1
        parts.push(PoundPart)
      }
      _ => {
        let text = self.read_text(in_plural)
        if !text.is_empty() {
          parts.push(TextPart(text))
        }
      }
    }
  }
  if nested {
    Err(self.error("the message ends inside a nested branch"))
  } else {
    Ok(parts)
  }
}

///|
fn MessageParser::parse_branch(
  self : MessageParser,
  in_plural : Bool,
) -> Result[Array[MessagePart], @validation.DeclarationError] {
  match self.expect('{') {
    Err(error) => Err(error)
    Ok(_) =>
      match self.parse_parts(true, in_plural) {
        Err(error) => Err(error)
        Ok(parts) =>
          match self.expect('}') {
            Err(error) => Err(error)
            Ok(_) => Ok(parts)
          }
      }
  }
}
