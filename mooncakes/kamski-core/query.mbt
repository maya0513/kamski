///|
/// Query-string reading (SPEC C-06). A key declared as an array in
/// the schema (including optional/union wrapping) collects every
/// repeated value and wraps a single value; other keys keep the
/// first value. Keys outside the schema keep their first value and
/// are stripped by validation. `+` and percent-decoding apply; a
/// broken escape stays raw, as in route params (C-01).
pub fn parse_query(query : String, schema : @validation.Schema?) -> @json.Json {
  let collected : Array[(String, Array[String])] = []
  if !query.is_empty() {
    for pair in split_char(query, '&') {
      if pair.is_empty() {
        continue
      }
      let (raw_key, raw_value) = match pair.find("=") {
        Some(at) => (pair[0:at].to_owned(), pair[at + 1:].to_owned())
        None => (pair, "")
      }
      let key = percent_decode(raw_key, true)
      let value = percent_decode(raw_value, true)
      let mut found = false
      for entry in collected {
        if entry.0 == key {
          entry.1.push(value)
          found = true
        }
      }
      if !found {
        collected.push((key, [value]))
      }
    }
  }
  let fields : Map[String, @json.Json] = Map([])
  for (key, values) in collected {
    let collects = match schema {
      Some(s) => s.field_collects_repeated(key)
      None => false
    }
    if collects {
      fields[key] = @json.Json::array(
        values.map(fn(v) { @json.Json::string(v) }),
      )
    } else {
      fields[key] = @json.Json::string(values[0])
    }
  }
  @json.Json::object(fields)
}
