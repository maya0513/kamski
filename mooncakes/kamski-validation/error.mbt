///|
/// Declaration errors are shared by every kamski package (SPEC X-01, V-10).
/// A declaration error always names the place, the cause, and the fix;
/// `kind` is a stable machine-readable category so callers can tell
/// failure modes apart (for example missing capability vs. wrong order
/// vs. instance mismatch, SPEC C-04) without parsing the message.
#derive(Eq, Debug)
pub(all) struct DeclarationError {
  kind : String
  location : String
  cause : String
  fix : String
}

///|
pub fn DeclarationError::new(
  kind~ : String,
  location~ : String,
  cause~ : String,
  fix~ : String,
) -> DeclarationError {
  { kind, location, cause, fix, }
}

///|
pub fn DeclarationError::message(self : DeclarationError) -> String {
  "\{self.location}: \{self.cause}; fix: \{self.fix}"
}

///|
pub impl Show for DeclarationError with fn output(self, logger) {
  logger.write_string(self.message())
}

///|
/// One segment of an issue path: an object field or an array index.
#derive(Eq, Debug)
pub(all) enum PathSegment {
  Field(String)
  Index(Int32)
}

///|
pub fn PathSegment::to_json(self : PathSegment) -> @json.Json {
  match self {
    Field(name) => @json.Json::string(name)
    Index(i) => @json.Json::number(i.to_double())
  }
}

///|
/// A single validation issue (SPEC V-01). `params` keeps declaration
/// order and carries the values the message template interpolates.
pub(all) struct Issue {
  path : Array[PathSegment]
  code : String
  message : String
  params : Array[(String, @json.Json)]
}

///|
pub fn Issue::to_json(self : Issue) -> @json.Json {
  let params : Map[String, @json.Json] = Map([])
  for (key, value) in self.params {
    params[key] = clone_json(value)
  }
  json_object([
    ("path", @json.Json::array(self.path.map(PathSegment::to_json))),
    ("code", @json.Json::string(self.code)),
    ("message", @json.Json::string(self.message)),
    ("params", @json.Json::object(params)),
  ])
}

///|
/// Deep-copies a JSON value so stored or returned values cannot be
/// mutated through a retained reference (SPEC X-03, X-05).
pub fn clone_json(value : @json.Json) -> @json.Json {
  match value {
    @json.Json::Array(items) => @json.Json::array(items.map(clone_json))
    @json.Json::Object(fields) => {
      let copy : Map[String, @json.Json] = Map([])
      for key, item in fields {
        copy[key] = clone_json(item)
      }
      @json.Json::object(copy)
    }
    _ => value
  }
}

///|
/// Builds a JSON object from ordered pairs. The underlying map does not
/// promise iteration order, so anything whose order is part of the spec
/// (description fields) is carried in arrays, never in object keys.
pub fn json_object(pairs : Array[(String, @json.Json)]) -> @json.Json {
  let fields : Map[String, @json.Json] = Map([])
  for (key, value) in pairs {
    fields[key] = value
  }
  @json.Json::object(fields)
}

///|
/// Reads one field of a JSON object value.
pub fn json_field(value : @json.Json, name : String) -> @json.Json? {
  match value {
    @json.Json::Object(fields) => fields.get(name)
    _ => None
  }
}
