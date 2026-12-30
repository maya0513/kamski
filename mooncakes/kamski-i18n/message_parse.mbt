///|
fn MessageParser::parse_plural_options(
  self : MessageParser,
  ordinal : Bool,
) -> Result[
  (Double, Array[(PluralSelector, Array[MessagePart])]),
  @validation.DeclarationError,
] {
  let mut offset = 0.0
  let options : Array[(PluralSelector, Array[MessagePart])] = []
  let mut seen_other = false
  while true {
    self.skip_space()
    match self.peek() {
      Some('}') => {
        self.pos += 1
        break
      }
      None => return Err(self.error("the plural argument is not closed"))
      _ => ()
    }
    let selector : PluralSelector = if self.peek() == Some('=') {
      self.pos += 1
      let start = self.pos
      if self.peek() == Some('-') {
        self.pos += 1
      }
      while self.pos < self.chars.length() &&
            (
              self.chars[self.pos].is_ascii_digit() ||
              self.chars[self.pos] == '.'
            ) {
        self.pos += 1
      }
      let text = String::from_array(self.chars[start:self.pos])
      let negative = text.has_prefix("-")
      match parse_decimal(if negative { text[1:].to_owned() } else { text }) {
        Some(value) => ExactSelector(if negative { -value } else { value })
        None =>
          return Err(self.error("exact selector =\{text} is not a number"))
      }
    } else {
      let word = self.read_word()
      if word == "offset" {
        match self.expect(':') {
          Err(error) => return Err(error)
          Ok(_) => ()
        }
        self.skip_space()
        let digits = self.read_word()
        match parse_decimal(digits) {
          Some(value) => offset = value
          None => return Err(self.error("offset \{digits} is not a number"))
        }
        continue
      }
      if !["zero", "one", "two", "few", "many", "other"].contains(word) {
        return Err(
          self.error(
            "plural selector \{word} is not zero, one, two, few, many, other, or an exact =N",
          ),
        )
      }
      if word == "other" {
        seen_other = true
      }
      CategorySelector(word)
    }
    match self.parse_branch(true) {
      Ok(branch) => options.push((selector, branch))
      Err(error) => return Err(error)
    }
  }
  if options.is_empty() || !seen_other {
    return Err(
      self.error("a plural or selectordinal argument needs an other branch"),
    )
  }
  let _ = ordinal
  Ok((offset, options))
}

///|
fn MessageParser::parse_argument(
  self : MessageParser,
) -> Result[MessagePart, @validation.DeclarationError] {
  let name = self.read_word()
  if name.is_empty() {
    return Err(self.error("an argument needs a name"))
  }
  self.skip_space()
  match self.peek() {
    Some('}') => {
      self.pos += 1
      return Ok(ArgPart(name))
    }
    Some(',') => self.pos += 1
    _ => return Err(self.error("expected ',' or '}' after argument \{name}"))
  }
  let kind = self.read_word()
  self.skip_space()
  let has_style = match self.peek() {
    Some(',') => {
      self.pos += 1
      true
    }
    Some('}') => false
    _ => return Err(self.error("expected ',' or '}' after \{name}, \{kind}"))
  }
  match kind {
    "number" => {
      let style = if has_style {
        self.skip_space()
        // Skeleton styles (::percent) and named styles both arrive
        // here; only the supported subset is accepted by name.
        if self.peek() == Some(':') {
          self.pos += 1
          match self.expect(':') {
            Err(error) => return Err(error)
            Ok(_) => ()
          }
        }
        let word = self.read_word()
        match word {
          "integer" => IntegerStyle
          "percent" => PercentStyle
          "decimal" => DecimalStyle
          _ =>
            return Err(
              self.error(
                "number style \{word} is not supported; use integer, percent, or decimal",
              ),
            )
        }
      } else {
        DecimalStyle
      }
      match self.expect('}') {
        Err(error) => Err(error)
        Ok(_) => Ok(NumberPart(name, style))
      }
    }
    "date" | "time" => {
      let style = if has_style {
        let word = self.read_word()
        match word {
          "short" => ShortStyle
          "medium" => MediumStyle
          "long" => LongStyle
          "full" => FullStyle
          _ =>
            return Err(
              self.error(
                "\{kind} style \{word} is not short, medium, long, or full",
              ),
            )
        }
      } else {
        MediumStyle
      }
      match self.expect('}') {
        Err(error) => Err(error)
        Ok(_) => Ok(DatePart(name, kind == "time", style))
      }
    }
    "plural" | "selectordinal" => {
      if !has_style {
        return Err(self.error("a \{kind} argument needs branches"))
      }
      match self.parse_plural_options(kind == "selectordinal") {
        Err(error) => Err(error)
        Ok((offset, options)) =>
          Ok(PluralPart(name, offset, options, kind == "selectordinal"))
      }
    }
    "select" => {
      if !has_style {
        return Err(self.error("a select argument needs branches"))
      }
      let options : Array[(String, Array[MessagePart])] = []
      let mut seen_other = false
      while true {
        self.skip_space()
        match self.peek() {
          Some('}') => {
            self.pos += 1
            break
          }
          None => return Err(self.error("the select argument is not closed"))
          _ => ()
        }
        let key = self.read_word()
        if key.is_empty() {
          return Err(self.error("a select branch needs a key"))
        }
        if key == "other" {
          seen_other = true
        }
        match self.parse_branch(false) {
          Ok(branch) => options.push((key, branch))
          Err(error) => return Err(error)
        }
      }
      if options.is_empty() || !seen_other {
        return Err(self.error("a select argument needs an other branch"))
      }
      Ok(SelectPart(name, options))
    }
    _ =>
      Err(
        self.error(
          "argument type \{kind} is not supported; use number, date, time, plural, selectordinal, or select",
        ),
      )
  }
}

///|
fn parse_message(
  text : String,
  location : String,
) -> Result[Array[MessagePart], @validation.DeclarationError] {
  let parser : MessageParser = { chars: text.to_array(), pos: 0, location, }
  parser.parse_parts(false, false)
}
