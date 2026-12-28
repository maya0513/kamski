///|
/// Frontmatter (SPEC CT-05). The core does not parse YAML: it owns
/// the split and the YAML-to-value conversion contract, and the
/// embedding layer supplies the parser. The contract: a mapping with
/// string keys (non-string and duplicate keys are rejected by the
/// adapter), anchors and aliases already resolved by the parser,
/// plain scalars read under the YAML 1.2 core schema only — yes, no,
/// on, off, and timestamps stay strings — non-finite floats refused,
/// and an empty block is an empty mapping.
pub(all) enum YamlValue {
  YamlNull
  YamlBool(Bool)
  YamlInt(Int64)
  YamlFloat(Double)
  YamlString(String)
  YamlArray(Array[YamlValue])
  YamlMapping(Array[(YamlValue, YamlValue)])
}

///|
/// Splits a leading frontmatter block from the body. Returns the raw
/// YAML text (None when there is no block) and the body. An
/// unterminated block is an error, not a body that happens to start
/// with dashes.
pub fn split_frontmatter(
  text : String,
) -> Result[(String?, String), @validation.DeclarationError] {
  let lines = split_lines(text)
  if lines.is_empty() || trim_ws(lines[0]) != "---" {
    return Ok((None, text))
  }
  let mut index = 1
  while index < lines.length() {
    let marker = trim_ws(lines[index])
    if marker == "---" || marker == "..." {
      let yaml = lines[1:index].join("\n")
      let body = lines[index + 1:].join("\n")
      return Ok((Some(yaml), body))
    }
    index += 1
  }
  Err(
    decl_error(
      "invalid_frontmatter",
      "frontmatter",
      "the frontmatter block is not terminated",
      "close the block with a --- line",
    ),
  )
}

///|
/// Converts a parsed YAML value to JSON under the contract above.
pub fn yaml_to_json(
  value : YamlValue,
) -> Result[@json.Json, @validation.DeclarationError] {
  match value {
    YamlNull => Ok(@json.Json::null())
    YamlBool(flag) => Ok(@json.Json::boolean(flag))
    YamlInt(number) => Ok(@json.Json::number(number.to_double()))
    YamlFloat(number) =>
      if number.is_finite() {
        Ok(@json.Json::number(number))
      } else {
        Err(
          decl_error(
            "invalid_frontmatter",
            "frontmatter",
            "a non-finite float (.inf or .nan) cannot be a content value",
            "write a finite number or a quoted string",
          ),
        )
      }
    YamlString(text) => Ok(@json.Json::string(text))
    YamlArray(items) => {
      let converted : Array[@json.Json] = []
      for item in items {
        match yaml_to_json(item) {
          Ok(json) => converted.push(json)
          Err(error) => return Err(error)
        }
      }
      Ok(@json.Json::array(converted))
    }
    YamlMapping(pairs) => {
      let fields : Array[(String, @json.Json)] = []
      for (key, item) in pairs {
        match key {
          YamlString(name) => {
            if fields.any(fn(entry) { entry.0 == name }) {
              return Err(
                decl_error(
                  "invalid_frontmatter",
                  "frontmatter",
                  "key \{name} is declared twice",
                  "declare each frontmatter key once",
                ),
              )
            }
            match yaml_to_json(item) {
              Ok(json) => fields.push((name, json))
              Err(error) => return Err(error)
            }
          }
          _ =>
            return Err(
              decl_error(
                "invalid_frontmatter",
                "frontmatter",
                "a mapping key is not a string",
                "use string keys in frontmatter",
              ),
            )
        }
      }
      Ok(@validation.json_object(fields))
    }
  }
}

///|
fn parse_yaml_int(text : String) -> Int64? {
  let mut rest = text
  let mut sign = 1L
  if rest.has_prefix("-") {
    sign = -1L
    rest = rest[1:].to_owned()
  } else if rest.has_prefix("+") {
    rest = rest[1:].to_owned()
  }
  let digits = rest.replace(old="_", new="")
  if digits.is_empty() {
    return None
  }
  let (radix, body) = if digits.has_prefix("0x") {
    (16L, digits[2:].to_owned())
  } else if digits.has_prefix("0o") {
    (8L, digits[2:].to_owned())
  } else {
    (10L, digits)
  }
  if body.is_empty() {
    return None
  }
  let mut value = 0L
  for c in body.to_array() {
    let digit = if c.is_ascii_digit() {
      (c.to_int() - '0'.to_int()).to_int64()
    } else if 'a' <= c && c <= 'f' {
      (c.to_int() - 'a'.to_int() + 10).to_int64()
    } else if 'A' <= c && c <= 'F' {
      (c.to_int() - 'A'.to_int() + 10).to_int64()
    } else {
      return None
    }
    if digit >= radix {
      return None
    }
    value = value * radix + digit
  }
  Some(sign * value)
}

///|
/// Reads one plain scalar under the YAML 1.2 core schema. Only
/// null, true/false, integers, and floats convert; yes/no/on/off
/// and timestamps remain strings (TV-07). A non-finite float
/// spelling is refused rather than converted.
pub fn yaml_scalar_to_json(
  text : String,
) -> Result[@json.Json, @validation.DeclarationError] {
  match text {
    "" | "~" | "null" | "Null" | "NULL" => Ok(@json.Json::null())
    "true" | "True" | "TRUE" => Ok(@json.Json::boolean(true))
    "false" | "False" | "FALSE" => Ok(@json.Json::boolean(false))
    ".inf" | ".Inf" | ".INF" | "-.inf" | "-.Inf" | "-.INF" | "+.inf" |
    "+.Inf" | "+.INF" | ".nan" | ".NaN" | ".NAN" =>
      Err(
        decl_error(
          "invalid_frontmatter",
          "frontmatter",
          "scalar \{text} is a non-finite float",
          "write a finite number or a quoted string",
        ),
      )
    _ =>
      match parse_yaml_int(text) {
        Some(number) => Ok(@json.Json::number(number.to_double()))
        None => {
          // Core-schema float: digits with a fraction or exponent.
          let cleaned = text.replace(old="_", new="")
          let chars = cleaned.to_array()
          let mut index = 0
          if index < chars.length() &&
            (chars[index] == '-' || chars[index] == '+') {
            index += 1
          }
          let mut digits = 0
          let mut dot = false
          let mut exponent = false
          let mut valid = true
          while index < chars.length() {
            let c = chars[index]
            if c.is_ascii_digit() {
              digits += 1
            } else if c == '.' && !dot && !exponent {
              dot = true
            } else if (c == 'e' || c == 'E') && !exponent && digits > 0 {
              exponent = true
              if index + 1 < chars.length() &&
                (chars[index + 1] == '-' || chars[index + 1] == '+') {
                index += 1
              }
            } else {
              valid = false
              break
            }
            index += 1
          }
          if valid && digits > 0 && (dot || exponent) {
            // The spelling is validated; the value is read by the
            // platform number parser through JSON.
            match (@json.parse(cleaned) catch { _ => @json.Json::null() }) {
              @json.Json::Number(value, ..) =>
                if value.is_finite() {
                  Ok(@json.Json::number(value))
                } else {
                  Err(
                    decl_error(
                      "invalid_frontmatter",
                      "frontmatter",
                      "scalar \{text} is not finite",
                      "write a finite number",
                    ),
                  )
                }
              _ => Ok(@json.Json::string(text))
            }
          } else {
            Ok(@json.Json::string(text))
          }
        }
      }
  }
}

///|
/// Splits frontmatter and converts it with the embedding layer's
/// YAML parser. No block and an empty block both give an empty
/// mapping; a non-mapping block is an error.
pub fn frontmatter_data(
  text : String,
  parse_yaml : (String) -> Result[YamlValue, String],
) -> Result[(@json.Json, String), @validation.DeclarationError] {
  match split_frontmatter(text) {
    Err(error) => Err(error)
    Ok((None, body)) => Ok((@validation.json_object([]), body))
    Ok((Some(yaml), body)) => {
      if trim_ws(yaml).is_empty() {
        return Ok((@validation.json_object([]), body))
      }
      match parse_yaml(yaml) {
        Err(reason) =>
          Err(
            decl_error(
              "invalid_frontmatter",
              "frontmatter",
              "the YAML parser refused the block: \{reason}",
              "fix the frontmatter YAML",
            ),
          )
        Ok(value) =>
          match value {
            YamlMapping(_) =>
              match yaml_to_json(value) {
                Ok(json) => Ok((json, body))
                Err(error) => Err(error)
              }
            _ =>
              Err(
                decl_error(
                  "invalid_frontmatter",
                  "frontmatter",
                  "the frontmatter block is not a mapping",
                  "declare frontmatter as key/value pairs",
                ),
              )
          }
      }
    }
  }
}
