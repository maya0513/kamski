///|
/// Frontend config validation (SPEC F-21). The core config declares
/// core settings only; unknown keys are refused at every level, so
/// build-layer settings like cloudflare or images cannot slip
/// through silently. Defaults are filled, the input is not mutated,
/// and the result is an owned value. Problems are collected.
pub(all) struct FrontendConfig {
  site : @core.SiteOrigin?
  site_override_env : String?
  title : String?
  lang : String
  swap_navigation : Bool
  routes_dir : String
  endpoints_dir : String
  public_dir : String
  out_dir : String
  openapi_title : String?
  openapi_version : String?
  openapi_path : String?
  trusted_client_ip_header : String?
  csp : CspDecl
}

///|
fn config_keys() -> Array[String] {
  [
    "site", "siteOverrideEnv", "title", "lang", "swapNavigation",
    "routesDir", "endpointsDir", "publicDir", "outDir", "openapi",
    "trustedClientIpHeader", "csp",
  ]
}

///|
pub fn parse_config(
  input : @json.Json,
) -> Result[FrontendConfig, @validation.DeclarationError] {
  let problems : Array[String] = []
  let fields = match input {
    @json.Json::Object(fields) => fields
    _ =>
      return Err(
        decl_error(
          "invalid_config",
          "config",
          "the config is not an object",
          "declare the config as an object of core settings",
        ),
      )
  }
  for key, _ in fields {
    if !config_keys().contains(key) {
      problems.push("unknown config key \{key}")
    }
  }
  fn string_field(
    input : @json.Json,
    key : String,
    problems : Array[String],
  ) -> String? {
    match @validation.json_field(input, key) {
      None | Some(@json.Json::Null) => None
      Some(@json.Json::String(text)) => Some(text)
      Some(_) => {
        problems.push("config \{key} is not a string")
        None
      }
    }
  }
  let site = match string_field(input, "site", problems) {
    Some(text) =>
      match @core.SiteOrigin::parse(text) {
        Ok(origin) => Some(origin)
        Err(error) => {
          problems.push("config site: \{error.cause}")
          None
        }
      }
    None => None
  }
  let lang = match string_field(input, "lang", problems) {
    Some(text) =>
      match @i18n.Locale::parse(text) {
        Ok(locale) => locale.to_string()
        Err(error) => {
          problems.push("config lang: \{error.cause}")
          "en"
        }
      }
    None => "en"
  }
  let swap_navigation = match @validation.json_field(input, "swapNavigation") {
    None => true
    Some(@json.Json::True) => true
    Some(@json.Json::False) => false
    Some(_) => {
      problems.push("config swapNavigation is not a boolean")
      true
    }
  }
  fn dir_field(
    input : @json.Json,
    key : String,
    fallback : String,
    problems : Array[String],
  ) -> String {
    match string_field(input, key, problems) {
      Some(text) =>
        if text.is_empty() || text.any(fn(c) { c.is_control() }) {
          problems.push("config \{key} is not a usable directory")
          fallback
        } else {
          text
        }
      None => fallback
    }
  }
  let mut openapi_title : String? = None
  let mut openapi_version : String? = None
  let mut openapi_path : String? = None
  match @validation.json_field(input, "openapi") {
    None | Some(@json.Json::Null) => ()
    Some(@json.Json::Object(openapi_fields)) => {
      for key, _ in openapi_fields {
        if !["title", "version", "path"].contains(key) {
          problems.push("unknown config openapi key \{key}")
        }
      }
      let openapi = @validation.json_field(input, "openapi").unwrap()
      openapi_title = string_field(openapi, "title", problems)
      openapi_version = string_field(openapi, "version", problems)
      openapi_path = string_field(openapi, "path", problems)
      match openapi_path {
        Some(path) =>
          if !path.has_prefix("/") {
            problems.push("config openapi.path is not an absolute path")
          }
        None => ()
      }
    }
    Some(_) => problems.push("config openapi is not an object")
  }
  let mut csp = default_csp()
  match @validation.json_field(input, "csp") {
    None | Some(@json.Json::Null) => ()
    Some(@json.Json::Object(csp_fields)) => {
      for key, _ in csp_fields {
        if key != "directives" {
          problems.push("unknown config csp key \{key}")
        }
      }
      match @validation.json_field(
        @validation.json_field(input, "csp").unwrap(),
        "directives",
      ) {
        Some(@json.Json::Object(directive_fields)) => {
          let directives : Array[(String, Array[String])] = []
          for name, value in directive_fields {
            match value {
              @json.Json::Array(items) => {
                let sources : Array[String] = []
                for item in items {
                  match item {
                    @json.Json::String(source) => sources.push(source)
                    _ =>
                      problems.push(
                        "config csp directive \{name} has a non-string source",
                      )
                  }
                }
                directives.push((name, sources))
              }
              _ =>
                problems.push(
                  "config csp directive \{name} is not an array of sources",
                )
            }
          }
          match csp_decl(directives) {
            Ok(declared) => csp = declared
            Err(error) => problems.push("config csp: \{error.cause}")
          }
        }
        Some(_) => problems.push("config csp.directives is not an object")
        None => problems.push("config csp declares no directives")
      }
    }
    Some(_) => problems.push("config csp is not an object")
  }
  let trusted = string_field(input, "trustedClientIpHeader", problems)
  match trusted {
    Some(header) =>
      if !valid_attr_name(header.to_lower()) {
        problems.push(
          "config trustedClientIpHeader \{header} is not a header name",
        )
      }
    None => ()
  }
  let site_override_env = string_field(input, "siteOverrideEnv", problems)
  let title = string_field(input, "title", problems)
  let routes_dir = dir_field(input, "routesDir", "src/routes", problems)
  let endpoints_dir = dir_field(
    input,
    "endpointsDir",
    "src/endpoints",
    problems,
  )
  let public_dir = dir_field(input, "publicDir", "public", problems)
  let out_dir = dir_field(input, "outDir", "dist", problems)
  if !problems.is_empty() {
    return Err(
      decl_error(
        "invalid_config",
        "config",
        problems.join("; "),
        "declare only core settings, with the documented shapes",
      ),
    )
  }
  Ok({
    site,
    site_override_env,
    title,
    lang,
    swap_navigation,
    routes_dir,
    endpoints_dir,
    public_dir,
    out_dir,
    openapi_title,
    openapi_version,
    openapi_path,
    trusted_client_ip_header: trusted.map(fn(header) { header.to_lower() }),
    csp,
  })
}
