///|
/// The props serializer (SPEC F-09). The wire form is JSON plus a
/// minimal tagged extension: a top-level date (ISO string) or bigint
/// (decimal string) becomes {"$kamski":"date","value":...}. A plain
/// object carrying its own $kamski key is escaped as
/// {"$kamski":"object","value":{...}}, so plain data round-trips
/// and __proto__ is an ordinary key. Nesting is capped, and the
/// encoded text is safe inside a script element: <, >, &, U+2028,
/// and U+2029 are \uXXXX-escaped, so </script> can never appear.
#derive(Eq, Debug)
pub(all) enum Value {
  VNull
  VBool(Bool)
  VNumber(Double)
  VString(String)
  VArray(Array[Value])
  VObject(Array[(String, Value)])
  VDate(String)
  VBigInt(String)
}

///|
/// The container nesting cap, boundary included, for both encode
/// and decode.
pub fn serializer_max_depth() -> Int32 {
  32
}

///|
fn serializer_error(cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_props_value", "props serializer", cause, "pass plain data, with a date or bigint only at the top level",
  )
}

///|
fn valid_bigint(text : String) -> Bool {
  let chars = text.to_array()
  let start = if !chars.is_empty() && chars[0] == '-' { 1 } else { 0 }
  if start >= chars.length() {
    return false
  }
  if chars.length() - start > 1 && chars[start] == '0' {
    return false
  }
  // "-0" is not canonical: the string is the value here, so a
  // second spelling of zero would be a distinct value.
  if start == 1 && chars[1] == '0' {
    return false
  }
  let mut i = start
  while i < chars.length() {
    if !chars[i].is_ascii_digit() {
      return false
    }
    i += 1
  }
  true
}

///|
fn valid_iso_date_value(text : String) -> Bool {
  // YYYY-MM-DD, or a date-time with T and an explicit zone.
  if text.length() == 10 {
    return @validation.is_valid_date(text)
  }
  text.length() > 19 &&
  @validation.is_valid_date(text[0:10].to_owned()) &&
  text.to_array()[10] == 'T' &&
  (
    text.has_suffix("Z") ||
    (
      text.length() >= 6 &&
      (
        text.to_array()[text.length() - 6] == '+' ||
        text.to_array()[text.length() - 6] == '-'
      )
    )
  )
}

///|
fn value_to_json_inner(
  value : Value,
  depth : Int32,
  top : Bool,
) -> Result[@json.Json, @validation.DeclarationError] {
  match value {
    VNull => Ok(@json.Json::null())
    VBool(flag) => Ok(@json.Json::boolean(flag))
    VNumber(number) =>
      if number.is_finite() {
        Ok(@json.Json::number(number))
      } else {
        Err(serializer_error("a non-finite number cannot be serialized"))
      }
    VString(text) => Ok(@json.Json::string(text))
    VDate(text) =>
      if !top {
        Err(
          serializer_error(
            "a date value is only representable at the top level",
          ),
        )
      } else if !valid_iso_date_value(text) {
        Err(serializer_error("date value \{text} is not an ISO date"))
      } else {
        Ok(
          @validation.json_object([
            ("$kamski", @json.Json::string("date")),
            ("value", @json.Json::string(text)),
          ]),
        )
      }
    VBigInt(text) =>
      if !top {
        Err(
          serializer_error(
            "a bigint value is only representable at the top level",
          ),
        )
      } else if !valid_bigint(text) {
        Err(
          serializer_error(
            "bigint value \{text} is not a canonical decimal integer",
          ),
        )
      } else {
        Ok(
          @validation.json_object([
            ("$kamski", @json.Json::string("bigint")),
            ("value", @json.Json::string(text)),
          ]),
        )
      }
    VArray(items) => {
      if depth > serializer_max_depth() {
        return Err(
          serializer_error(
            "nesting exceeds \{serializer_max_depth()} containers",
          ),
        )
      }
      let converted : Array[@json.Json] = []
      for item in items {
        match value_to_json_inner(item, depth + 1, false) {
          Ok(json) => converted.push(json)
          Err(error) => return Err(error)
        }
      }
      Ok(@json.Json::array(converted))
    }
    VObject(fields) => {
      if depth > serializer_max_depth() {
        return Err(
          serializer_error(
            "nesting exceeds \{serializer_max_depth()} containers",
          ),
        )
      }
      let seen : Array[String] = []
      let pairs : Array[(String, @json.Json)] = []
      for (name, field_value) in fields {
        if seen.contains(name) {
          return Err(serializer_error("key \{name} is declared twice"))
        }
        seen.push(name)
        match value_to_json_inner(field_value, depth + 1, false) {
          Ok(json) => pairs.push((name, json))
          Err(error) => return Err(error)
        }
      }
      let object = @validation.json_object(pairs)
      if seen.contains("$kamski") {
        Ok(
          @validation.json_object([
            ("$kamski", @json.Json::string("object")),
            ("value", object),
          ]),
        )
      } else {
        Ok(object)
      }
    }
  }
}

///|
/// The JSON form of a value, before script-safe text encoding.
pub fn value_to_json(
  value : Value,
) -> Result[@json.Json, @validation.DeclarationError] {
  value_to_json_inner(value, 1, true)
}

///|
/// Plain JSON as a value (props arriving from load).
pub fn value_from_json(json : @json.Json) -> Value {
  match json {
    @json.Json::Null => VNull
    @json.Json::True => VBool(true)
    @json.Json::False => VBool(false)
    @json.Json::Number(number, ..) => VNumber(number)
    @json.Json::String(text) => VString(text)
    @json.Json::Array(items) => VArray(items.map(value_from_json))
    @json.Json::Object(fields) => {
      let pairs : Array[(String, Value)] = []
      for name, field_value in fields {
        pairs.push((name, value_from_json(field_value)))
      }
      VObject(pairs)
    }
  }
}

///|
fn script_safe(text : String) -> String {
  let out : Array[String] = []
  for c in text.to_array() {
    match c {
      '<' => out.push("\\u003c")
      '>' => out.push("\\u003e")
      '&' => out.push("\\u0026")
      '\u{2028}' => out.push("\\u2028")
      '\u{2029}' => out.push("\\u2029")
      _ => out.push(c.to_string())
    }
  }
  out.join("")
}

///|
/// Encodes a value to script-safe JSON text.
pub fn encode_value(
  value : Value,
) -> Result[String, @validation.DeclarationError] {
  match value_to_json(value) {
    Ok(json) => Ok(script_safe(json.stringify()))
    Err(error) => Err(error)
  }
}

///|
fn json_to_value_inner(
  json : @json.Json,
  depth : Int32,
  top : Bool,
) -> Result[Value, @validation.DeclarationError] {
  match json {
    @json.Json::Null => Ok(VNull)
    @json.Json::True => Ok(VBool(true))
    @json.Json::False => Ok(VBool(false))
    @json.Json::Number(number, ..) =>
      if number.is_finite() {
        Ok(VNumber(number))
      } else {
        Err(serializer_error("a non-finite number cannot be decoded"))
      }
    @json.Json::String(text) => Ok(VString(text))
    @json.Json::Array(items) => {
      if depth > serializer_max_depth() {
        return Err(
          serializer_error(
            "nesting exceeds \{serializer_max_depth()} containers",
          ),
        )
      }
      let converted : Array[Value] = []
      for item in items {
        match json_to_value_inner(item, depth + 1, false) {
          Ok(value) => converted.push(value)
          Err(error) => return Err(error)
        }
      }
      Ok(VArray(converted))
    }
    @json.Json::Object(fields) => {
      if depth > serializer_max_depth() {
        return Err(
          serializer_error(
            "nesting exceeds \{serializer_max_depth()} containers",
          ),
        )
      }
      let tag = json_string(@validation.json_field(json, "$kamski"))
      let keys : Array[String] = []
      for name, _ in fields {
        keys.push(name)
      }
      match tag {
        Some(kind) if keys.length() == 2 && keys.contains("value") => {
          let inner = @validation.json_field(json, "value").unwrap()
          match kind {
            "date" =>
              if !top {
                Err(
                  serializer_error(
                    "a tagged date below the top level is not representable",
                  ),
                )
              } else {
                match inner {
                  @json.Json::String(text) =>
                    if valid_iso_date_value(text) {
                      Ok(VDate(text))
                    } else {
                      Err(
                        serializer_error(
                          "tagged date \{text} is not an ISO date",
                        ),
                      )
                    }
                  _ =>
                    Err(serializer_error("a tagged date needs a string value"))
                }
              }
            "bigint" =>
              if !top {
                Err(
                  serializer_error(
                    "a tagged bigint below the top level is not representable",
                  ),
                )
              } else {
                match inner {
                  @json.Json::String(text) =>
                    if valid_bigint(text) {
                      Ok(VBigInt(text))
                    } else {
                      Err(
                        serializer_error(
                          "tagged bigint \{text} is not a canonical decimal integer",
                        ),
                      )
                    }
                  _ =>
                    Err(
                      serializer_error("a tagged bigint needs a string value"),
                    )
                }
              }
            "object" =>
              match inner {
                @json.Json::Object(_) =>
                  // The wrapped object is plain data; decode it
                  // without re-reading its own $kamski key as a tag.
                  decode_plain_object(inner, depth)
                _ =>
                  Err(serializer_error("a tagged object needs an object value"))
              }
            _ => Err(serializer_error("unknown $kamski tag \{kind}"))
          }
        }
        _ => decode_plain_object(json, depth)
      }
    }
  }
}

///|
fn decode_plain_object(
  json : @json.Json,
  depth : Int32,
) -> Result[Value, @validation.DeclarationError] {
  match json {
    @json.Json::Object(fields) => {
      let pairs : Array[(String, Value)] = []
      for name, field_value in fields {
        match json_to_value_inner(field_value, depth + 1, false) {
          Ok(value) => pairs.push((name, value))
          Err(error) => return Err(error)
        }
      }
      Ok(VObject(pairs))
    }
    _ => Err(serializer_error("expected an object value"))
  }
}

///|
/// Decodes script-safe JSON text back to a value. Unknown tags and
/// malformed text are errors, never plain-data guesses.
pub fn decode_value(
  text : String,
) -> Result[Value, @validation.DeclarationError] {
  let json = @json.parse(text) catch {
    _ => return Err(serializer_error("the encoded value is not JSON"))
  }
  json_to_value_inner(json, 1, true)
}
