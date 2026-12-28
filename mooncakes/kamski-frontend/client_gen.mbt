///|
/// Generated client (SPEC F-24). The input is backend declaration
/// introspection plus client function names — the one fact the
/// declaration does not carry — so no parallel metadata exists to
/// drift (B-53). Each endpoint becomes an async function returning
/// {body, headers}; declared error statuses throw DeclaredApiError
/// with the typed body and declared headers, other failures throw
/// ApiError. SSE, socket, and webhook endpoints are refused by kind.
fn declaration_string(
  declaration : @json.Json,
  key : String,
) -> String {
  json_string(@validation.json_field(declaration, key)).unwrap_or("")
}

///|
fn declaration_number(
  declaration : @json.Json,
  key : String,
) -> Int32 {
  match @validation.json_field(declaration, key) {
    Some(@json.Json::Number(value, ..)) => value.to_int()
    _ => 0
  }
}

///|
fn auth_provides(declaration : @json.Json, capability : String) -> Bool {
  let auth = @validation.json_field(declaration, "auth")
  let requirements = auth.bind(fn(value) {
    @validation.json_field(value, "requirements")
  })
  match requirements {
    Some(@json.Json::Array(items)) =>
      items.any(fn(requirement) {
        match @validation.json_field(requirement, "provides") {
          Some(@json.Json::Array(provides)) =>
            provides.any(fn(entry) {
              entry == @json.Json::string(capability)
            })
          _ => false
        }
      })
    _ => false
  }
}

///|
fn header_type(headers : @json.Json?) -> String {
  match headers {
    Some(@json.Json::Array(items)) => {
      if items.is_empty() {
        return "Record<string, never>"
      }
      let parts = items.map(fn(header) {
        let name = declaration_string(header, "name").to_lower()
        let required = match @validation.json_field(header, "required") {
          Some(@json.Json::True) => true
          _ => false
        }
        if required {
          ts_property(name) + ": string"
        } else {
          ts_property(name) + "?: string"
        }
      })
      "{ " + parts.join("; ") + " }"
    }
    _ => "Record<string, never>"
  }
}

///|
fn header_reader(headers : @json.Json?) -> String {
  match headers {
    Some(@json.Json::Array(items)) => {
      let parts = items.map(fn(header) {
        let name = declaration_string(header, "name").to_lower()
        ts_property(name) +
        ": response.headers.get(" +
        @json.Json::string(name).stringify() +
        ") ?? undefined"
      })
      "{ " + parts.join(", ") + " }"
    }
    _ => "{}"
  }
}

///|
fn generate_endpoint(
  declaration : @json.Json,
  name : String,
) -> Result[String, @validation.DeclarationError] {
  match @backend.check_client_expressible(declaration) {
    Ok(_) => ()
    Err(error) => return Err(error)
  }
  let method = declaration_string(declaration, "method")
  let path = declaration_string(declaration, "path")
  let status = declaration_number(declaration, "status")
  let input = @validation.json_field(declaration, "input")
    .unwrap_or(@json.Json::null())
  let body_kind = declaration_string(input, "bodyKind")
  let output = @validation.json_field(declaration, "output")
    .unwrap_or(@json.Json::null())
  let output_kind = declaration_string(output, "kind")
  let errors = match @validation.json_field(declaration, "errors") {
    Some(@json.Json::Array(items)) => items
    _ => []
  }
  let response_headers = @validation.json_field(
    declaration,
    "responseHeaders",
  )
  // Input type: only the positions the declaration carries.
  let input_parts : Array[String] = []
  for position in ["params", "query", "headers"] {
    match @validation.json_field(input, position) {
      Some(@json.Json::Null) | None => ()
      Some(description) =>
        input_parts.push(position + ": " + ts_type(description))
    }
  }
  if body_kind != "none" {
    input_parts.push(
      "body: " +
      description_or_unknown(@validation.json_field(input, "body")),
    )
  }
  let input_type = if input_parts.is_empty() {
    "Record<string, never>"
  } else {
    "{ " + input_parts.join("; ") + " }"
  }
  let body_type = match output_kind {
    "json" => description_or_unknown(@validation.json_field(output, "schema"))
    "no_content" | "redirect" => "undefined"
    _ => "string"
  }
  let lines : Array[String] = []
  lines.push(
    "export async function " +
    name +
    "(input: " +
    input_type +
    ", options: KamskiClientOptions = {}): Promise<{ body: " +
    body_type +
    "; headers: " +
    header_type(response_headers) +
    " }> {",
  )
  // Path with params substituted; a rest param joins its segments.
  let segments = split_char(path, '/')
  let path_parts : Array[String] = []
  for segment in segments {
    if segment.has_prefix("[...") && segment.has_suffix("]") {
      let param = segment[4:segment.length() - 1].to_owned()
      path_parts.push(
        "input.params." +
        param +
        ".map((segment) => encodeURIComponent(segment)).join(\"/\")",
      )
    } else if segment.has_prefix("[") && segment.has_suffix("]") {
      let param = segment[1:segment.length() - 1].to_owned()
      path_parts.push(
        "encodeURIComponent(String(input.params." + param + "))",
      )
    } else if !segment.is_empty() {
      path_parts.push(@json.Json::string(segment).stringify())
    }
  }
  lines.push(
    "  const path = \"/\" + [" + path_parts.join(", ") + "].join(\"/\");",
  )
  lines.push("  const query = new URLSearchParams();")
  if @validation.json_field(input, "query") is Some(@json.Json::Object(_)) {
    lines.push(
      "  for (const [key, value] of Object.entries(input.query ?? {})) {",
    )
    lines.push("    if (value === undefined) continue;")
    lines.push(
      "    if (Array.isArray(value)) for (const item of value) query.append(key, String(item));",
    )
    lines.push("    else query.set(key, String(value));")
    lines.push("  }")
  }
  lines.push(
    "  const url = (options.baseUrl ?? \"\") + path + (query.size > 0 ? `?${query}` : \"\");",
  )
  lines.push("  const headers: Record<string, string> = {};")
  if @validation.json_field(input, "headers") is Some(@json.Json::Object(_)) {
    lines.push(
      "  for (const [key, value] of Object.entries(input.headers ?? {})) {",
    )
    lines.push(
      "    if (value !== undefined) headers[key.toLowerCase()] = String(value);",
    )
    lines.push("  }")
  }
  let unsafe = !["GET", "HEAD", "OPTIONS"].contains(method)
  if unsafe && auth_provides(declaration, "csrf") {
    lines.push(
      "  const csrfToken = options.csrfToken ?? kamskiCookie(options.csrfCookieName ?? \"kamski_csrf\");",
    )
    lines.push(
      "  if (csrfToken !== undefined) headers[\"x-csrf-token\"] = csrfToken;",
    )
  }
  if @validation.json_field(declaration, "idempotency") is Some(_) {
    lines.push(
      "  headers[\"idempotency-key\"] = options.idempotencyKey ?? options.generateIdempotencyKey?.() ?? crypto.randomUUID();",
    )
  }
  let credentials = match @validation.json_field(declaration, "cors") {
    Some(cors) =>
      if (match @validation.json_field(cors, "credentials") {
        Some(@json.Json::True) => true
        _ => false
      }) {
        "include"
      } else {
        "omit"
      }
    None => "same-origin"
  }
  lines.push("  const init: RequestInit = {")
  lines.push("    method: " + @json.Json::string(method).stringify() + ",")
  lines.push("    headers,")
  lines.push("    credentials: \"" + credentials + "\",")
  match body_kind {
    "json" => {
      lines.push("    body: JSON.stringify(input.body),")
    }
    "form" => {
      lines.push("  };")
      lines.push("  const form = new URLSearchParams();")
      lines.push(
        "  for (const [key, value] of Object.entries(input.body ?? {})) {",
      )
      lines.push("    if (value === undefined) continue;")
      lines.push(
        "    if (Array.isArray(value)) for (const item of value) form.append(key, String(item));",
      )
      lines.push("    else form.set(key, String(value));")
      lines.push("  }")
      lines.push("  init.body = form;")
    }
    "multipart" => {
      lines.push("  };")
      lines.push("  const form = new FormData();")
      lines.push(
        "  for (const [key, value] of Object.entries(input.body ?? {})) {",
      )
      lines.push("    if (value === undefined) continue;")
      lines.push(
        "    if (Array.isArray(value)) for (const item of value) form.append(key, item as Blob);",
      )
      lines.push("    else form.set(key, value as Blob);")
      lines.push("  }")
      lines.push("  init.body = form;")
    }
    "text" => {
      lines.push("    body: String(input.body),")
    }
    _ => ()
  }
  if body_kind == "json" {
    lines.push("  };")
    lines.push("  headers[\"content-type\"] = \"application/json\";")
  } else if body_kind != "form" && body_kind != "multipart" {
    lines.push("  };")
  }
  lines.push(
    "  const response = await (options.fetch ?? fetch)(url, init);",
  )
  for error in errors {
    let error_status = declaration_number(error, "status")
    lines.push("  if (response.status === \{error_status}) {")
    lines.push(
      "    throw new DeclaredApiError(response.status, await kamskiBody(response), " +
      header_reader(@validation.json_field(error, "headers")) +
      ");",
    )
    lines.push("  }")
  }
  lines.push("  if (response.status !== \{status}) {")
  lines.push(
    "    throw new ApiError(response.status, await kamskiBody(response));",
  )
  lines.push("  }")
  match output_kind {
    "no_content" | "redirect" =>
      lines.push(
        "  return { body: undefined, headers: " +
        header_reader(response_headers) +
        " };",
      )
    "raw" | "csv" =>
      lines.push(
        "  return { body: await response.text(), headers: " +
        header_reader(response_headers) +
        " };",
      )
    _ =>
      lines.push(
        "  return { body: (await kamskiBody(response)) as " +
        body_type +
        ", headers: " +
        header_reader(response_headers) +
        " };",
      )
  }
  lines.push("}")
  lines.push("")
  Ok(lines.join("\n"))
}

///|
/// Generates the client module for a router's declarations. Function
/// names pair with declarations in order; a count mismatch or an
/// invalid or duplicate name is a declaration error. Generation is
/// deterministic and covers the whole router.
pub fn generate_client(
  declarations : @json.Json,
  function_names : Array[String],
) -> Result[String, @validation.DeclarationError] {
  let items = match declarations {
    @json.Json::Array(items) => items
    _ =>
      return Err(
        decl_error(
          "invalid_client_generation",
          "generated client",
          "declarations are not an array",
          "pass backend declaration introspection",
        ),
      )
  }
  if items.length() != function_names.length() {
    return Err(
      decl_error(
        "invalid_client_generation",
        "generated client",
        "\{function_names.length()} function names for \{items.length()} endpoints",
        "supply one client function name per endpoint, in declaration order",
      ),
    )
  }
  let seen : Array[String] = []
  for name in function_names {
    let chars = name.to_array()
    let valid = !chars.is_empty() &&
      (chars[0].is_ascii_alphabetic() || chars[0] == '_' || chars[0] == '$') &&
      chars.all(fn(c) {
        (c.is_ascii_alphabetic() || c.is_ascii_digit()) || c == '_' || c == '$'
      })
    if !valid {
      return Err(
        decl_error(
          "invalid_client_generation",
          "generated client",
          "function name \{name} is not a valid identifier",
          "name client functions with JavaScript identifiers",
        ),
      )
    }
    if seen.contains(name) {
      return Err(
        decl_error(
          "invalid_client_generation",
          "generated client",
          "function name \{name} is declared twice",
          "name each client function once",
        ),
      )
    }
    seen.push(name)
  }
  let parts : Array[String] = [client_preamble()]
  for index, declaration in items {
    match generate_endpoint(declaration, function_names[index]) {
      Ok(source) => parts.push(source)
      Err(error) => return Err(error)
    }
  }
  Ok(parts.join("\n"))
}

///|
/// Generates the client module directly from a router.
pub fn generate_client_for_router(
  router : @backend.Router,
  function_names : Array[String],
) -> Result[String, @validation.DeclarationError] {
  generate_client(router.declarations(), function_names)
}
