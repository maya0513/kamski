/// Request body reading (B-07, B-11). Media types are strict: the
/// essence must match the declaration. Form and multipart fields
/// share one collection rule: array fields gather every entry,
/// scalars keep the first, an empty optional coerce field is
/// omitted. A file part becomes {name, type, size, bytes} where
/// bytes is base64 text, the JSON-honest form of the payload;
/// `file_bytes` reads it back.

///|
fn media_essence(content_type : String) -> String {
  trim(split_char(content_type, ';')[0]).to_lower()
}

///|
fn media_parameter(content_type : String, name : String) -> String? {
  let parts = split_char(content_type, ';')
  for i in 1..<parts.length() {
    let piece = trim(parts[i])
    match piece.find("=") {
      Some(at) =>
        if trim(piece[0:at].to_owned()).to_lower() == name {
          let mut value = trim(piece[at + 1:].to_owned())
          if value.length() >= 2 &&
            value.has_prefix("\"") &&
            value.has_suffix("\"") {
            value = value[1:value.length() - 1].to_owned()
          }
          return Some(value)
        }
      None => ()
    }
  }
  None
}

///|
fn is_json_media(essence : String) -> Bool {
  essence == "application/json" || essence.has_suffix("+json")
}

///|
/// The bytes of a validated file value, or None when the value is
/// not a file object this package produced.
pub fn file_bytes(value : @json.Json) -> Bytes? {
  match json_string(@validation.json_field(value, "bytes")) {
    Some(encoded) => Some(@base64.decode(encoded)) catch { _ => None }
    None => None
  }
}

///|
fn percent_decode_form(text : String) -> String? {
  let bytes : Array[Byte] = []
  let chars = text.to_array()
  let mut i = 0
  while i < chars.length() {
    let c = chars[i]
    if c == '+' {
      bytes.push((32).to_byte())
      i += 1
    } else if c == '%' {
      if i + 2 >= chars.length() {
        return None
      }
      let hi = hex_digit(chars[i + 1])
      let lo = hex_digit(chars[i + 2])
      match (hi, lo) {
        (Some(h), Some(l)) => {
          bytes.push((h * 16 + l).to_byte())
          i += 3
        }
        _ => return None
      }
    } else {
      for byte in @utf8.encode(c.to_string()) {
        bytes.push(byte)
      }
      i += 1
    }
  }
  Some(@utf8.decode(Bytes::from_array(bytes[:])[:])) catch {
    _ => None
  }
}

///|
fn hex_digit(c : Char) -> Int32? {
  if c.is_ascii_digit() {
    Some(c.to_int() - '0'.to_int())
  } else if c >= 'a' && c <= 'f' {
    Some(c.to_int() - 'a'.to_int() + 10)
  } else if c >= 'A' && c <= 'F' {
    Some(c.to_int() - 'A'.to_int() + 10)
  } else {
    None
  }
}

///|
/// Collects form entries under the shared rule (B-11, F-23).
fn collect_fields(
  entries : Array[(String, @json.Json)],
  schema : @validation.Schema,
) -> @json.Json {
  let fields : Map[String, @json.Json] = Map([])
  let seen : Array[String] = []
  for (name, value) in entries {
    if schema.field_collects_repeated(name) {
      match fields.get(name) {
        Some(@json.Json::Array(items)) => {
          let grown = items.copy()
          grown.push(value)
          fields[name] = @json.Json::array(grown)
        }
        _ => fields[name] = @json.Json::array([value])
      }
      if !seen.contains(name) {
        seen.push(name)
      }
    } else if !seen.contains(name) {
      seen.push(name)
      // An empty optional coerce field is omitted, not validated
      // as an empty string the schema would reject.
      let omit = match (object_fields(schema), value) {
        (Some(declared), @json.Json::String(text)) if text.is_empty() =>
          match find_field(declared, name) {
            Some((_, @validation.Schema::Optional(inner))) =>
              inner is @validation.Schema::CoerceNumber(_) ||
              inner is @validation.Schema::CoerceBoolean
            _ => false
          }
        _ => false
      }
      if !omit {
        fields[name] = value
      }
    }
  }
  @json.Json::object(fields)
}

///|
fn parse_form_body(body : Bytes, schema : @validation.Schema) -> @json.Json? {
  let text = @utf8.decode(body[:]) catch { _ => return None }
  let entries : Array[(String, @json.Json)] = []
  if !text.is_empty() {
    for pair in split_char(text, '&') {
      if pair.is_empty() {
        continue
      }
      let (raw_key, raw_value) = match pair.find("=") {
        Some(at) => (pair[0:at].to_owned(), pair[at + 1:].to_owned())
        None => (pair, "")
      }
      match (percent_decode_form(raw_key), percent_decode_form(raw_value)) {
        (Some(key), Some(value)) =>
          entries.push((key, @json.Json::string(value)))
        _ => return None
      }
    }
  }
  Some(collect_fields(entries, schema))
}

///|
fn bytes_index_of(haystack : Bytes, needle : Bytes, from : Int32) -> Int32? {
  if needle.length() == 0 || haystack.length() < needle.length() {
    return None
  }
  let mut i = from
  while i + needle.length() <= haystack.length() {
    let mut matched = true
    for j in 0..<needle.length() {
      if haystack[i + j] != needle[j] {
        matched = false
        break
      }
    }
    if matched {
      return Some(i)
    }
    i += 1
  }
  None
}

///|
fn bytes_slice(body : Bytes, start : Int32, end : Int32) -> Bytes {
  let out : Array[Byte] = []
  for i in start..<end {
    out.push(body[i])
  }
  Bytes::from_array(out[:])
}

///|
fn disposition_parameter(disposition : String, name : String) -> String? {
  for part in split_char(disposition, ';') {
    let piece = trim(part)
    match piece.find("=") {
      Some(at) =>
        if trim(piece[0:at].to_owned()).to_lower() == name {
          let mut value = trim(piece[at + 1:].to_owned())
          if value.length() >= 2 &&
            value.has_prefix("\"") &&
            value.has_suffix("\"") {
            value = value[1:value.length() - 1].to_owned()
          }
          return Some(value)
        }
      None => ()
    }
  }
  None
}

///|
/// Multipart parsing. Malformed input is None, which dispatch
/// answers as invalid_form_data; a part is never half-read.
fn parse_multipart_body(
  body : Bytes,
  boundary : String,
  schema : @validation.Schema,
) -> @json.Json? {
  if boundary.is_empty() || boundary.length() > 200 {
    return None
  }
  let delimiter = @utf8.encode("--" + boundary)
  let entries : Array[(String, @json.Json)] = []
  let mut cursor = match bytes_index_of(body, delimiter, 0) {
    Some(at) => at + delimiter.length()
    None => return None
  }
  while true {
    // End of the whole body: "--" right after a delimiter.
    if cursor + 1 < body.length() &&
      body[cursor] == (45).to_byte() &&
      body[cursor + 1] == (45).to_byte() {
      return Some(collect_fields(entries, schema))
    }
    // Skip the line ending after the delimiter.
    if cursor + 1 < body.length() &&
      body[cursor] == (13).to_byte() &&
      body[cursor + 1] == (10).to_byte() {
      cursor += 2
    } else if cursor < body.length() && body[cursor] == (10).to_byte() {
      cursor += 1
    } else {
      return None
    }
    let header_end = match
      bytes_index_of(body, @utf8.encode("\r\n\r\n"), cursor) {
      Some(at) => at
      None =>
        match bytes_index_of(body, @utf8.encode("\n\n"), cursor) {
          Some(at) => at
          None => return None
        }
    }
    let header_text = @utf8.decode(bytes_slice(body, cursor, header_end)[:]) catch {
      _ => return None
    }
    let content_start = if header_text.contains("\r") ||
      bytes_index_of(body, @utf8.encode("\r\n\r\n"), cursor) == Some(header_end) {
      header_end + 4
    } else {
      header_end + 2
    }
    // Content runs to the CRLF before the next delimiter.
    let next = match bytes_index_of(body, delimiter, content_start) {
      Some(at) => at
      None => return None
    }
    let mut content_end = next
    if content_end >= 2 &&
      body[content_end - 2] == (13).to_byte() &&
      body[content_end - 1] == (10).to_byte() {
      content_end -= 2
    } else if content_end >= 1 && body[content_end - 1] == (10).to_byte() {
      content_end -= 1
    } else {
      return None
    }
    let content = bytes_slice(body, content_start, content_end)
    let mut disposition : String? = None
    let mut part_type = "text/plain"
    for line in split_char(header_text, '\n') {
      let cleaned = trim(line)
      match cleaned.find(":") {
        Some(at) => {
          let name = trim(cleaned[0:at].to_owned()).to_lower()
          let value = trim(cleaned[at + 1:].to_owned())
          if name == "content-disposition" {
            disposition = Some(value)
          } else if name == "content-type" {
            part_type = media_essence(value)
          }
        }
        None => ()
      }
    }
    let disposition = match disposition {
      Some(value) => value
      None => return None
    }
    if trim(split_char(disposition, ';')[0]).to_lower() != "form-data" {
      return None
    }
    let field_name = match disposition_parameter(disposition, "name") {
      Some(name) => name
      None => return None
    }
    match disposition_parameter(disposition, "filename") {
      Some(filename) =>
        // An untouched file input arrives as an empty filename with
        // no bytes; the field is omitted, not a zero-byte file.
        if !(filename.is_empty() && content.length() == 0) {
          entries.push(
            (
              field_name,
              @validation.json_object([
                ("name", @json.Json::string(filename)),
                ("type", @json.Json::string(part_type)),
                ("size", @json.Json::number(content.length().to_double())),
                ("bytes", @json.Json::string(@base64.encode(content[:]))),
              ]),
            ),
          )
        }
      None => {
        let text = @utf8.decode(content[:]) catch { _ => return None }
        entries.push((field_name, @json.Json::string(text)))
      }
    }
    cursor = next + delimiter.length()
  }
  None
}
