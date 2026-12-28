/// Response and declared-error header declaration checks (B-06, B-09).

///|
let reserved_response_headers : Array[String] = [
  "content-length", "content-type", "set-cookie", "transfer-encoding", "connection",
  "keep-alive", "te", "trailer", "upgrade", "host", "retry-after", "idempotency-replayed",
  "x-request-id", "location",
]

///|
fn check_header_decls(
  decls : Array[HeaderDecl],
  location : String,
) -> Array[HeaderDecl] raise DeclarationRaised {
  let normalized : Array[HeaderDecl] = []
  for decl in decls {
    let name = decl.name.to_lower()
    if !is_token(name) {
      raise DeclarationRaised(
        decl_error(
          "invalid_header_name",
          location,
          "header name \{decl.name} is not a valid header name",
          "declare response headers with token names",
        ),
      )
    }
    if reserved_response_headers.contains(name) ||
      name.has_prefix("access-control-") {
      raise DeclarationRaised(
        decl_error(
          "reserved_header",
          location,
          "header \{name} is owned by the framework",
          "remove \{name} from the declaration; the framework renders it",
        ),
      )
    }
    if normalized.any(fn(other) { other.name == name }) {
      raise DeclarationRaised(
        decl_error(
          "duplicate_header",
          location,
          "header \{name} is declared twice",
          "declare each response header once",
        ),
      )
    }
    check_described(decl.schema, location + " header " + name)
    check_placement(decl.schema, location + " header " + name, true, false)
    if !is_string_like(decl.schema) &&
      !(decl.schema is @validation.Schema::Number(_)) &&
      !(decl.schema is @validation.Schema::Boolean) {
      raise DeclarationRaised(
        decl_error(
          "invalid_header_schema",
          location,
          "header \{name} schema cannot be rendered from a header string",
          "declare header schemas as string-like, number, or boolean",
        ),
      )
    }
    normalized.push({ ..decl, name, })
  }
  normalized
}

///|
fn capability_kinds(auth : AuthDecl) -> Array[String] {
  match auth {
    Public => []
    Requirements(runners) => {
      let kinds : Array[String] = []
      for runner in runners {
        for provided in runner.declaration.provides {
          kinds.push(provided.kind)
        }
      }
      kinds
    }
  }
}
