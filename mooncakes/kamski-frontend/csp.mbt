///|
/// Content Security Policy declarations (SPEC F-08, F-20). The
/// default is a 'self' policy with object-src 'none', base-uri
/// 'self', and frame-ancestors 'none'. 'unsafe-inline' and
/// 'unsafe-eval' are declaration errors: the only inline-script path
/// is the nonce seam, which mints a fresh nonce per dispatch and
/// puts it in script-src. Static generation carries no nonce.
pub struct CspDecl {
  directives : Array[(String, Array[String])]
}

///|
fn known_directives() -> Array[String] {
  [
    "default-src", "script-src", "style-src", "img-src", "font-src",
    "connect-src", "media-src", "object-src", "frame-src", "child-src",
    "worker-src", "manifest-src", "base-uri", "form-action",
    "frame-ancestors", "upgrade-insecure-requests",
  ]
}

///|
pub fn default_csp() -> CspDecl {
  {
    directives: [
      ("default-src", ["'self'"]),
      ("script-src", ["'self'"]),
      ("style-src", ["'self'"]),
      ("img-src", ["'self'", "data:"]),
      ("object-src", ["'none'"]),
      ("base-uri", ["'self'"]),
      ("frame-ancestors", ["'none'"]),
    ],
  }
}

///|
/// Declares a policy from directives. Unknown directives, empty
/// values, 'none' combined with other sources, and unsafe keywords
/// are declaration errors.
pub fn csp_decl(
  directives : Array[(String, Array[String])],
) -> Result[CspDecl, @validation.DeclarationError] {
  if directives.is_empty() {
    return Err(
      decl_error(
        "invalid_csp",
        "content security policy",
        "the policy declares no directives",
        "declare directives, or use the default policy",
      ),
    )
  }
  let seen : Array[String] = []
  for (name, values) in directives {
    let name = name.to_lower()
    if !known_directives().contains(name) {
      return Err(
        decl_error(
          "invalid_csp",
          "content security policy",
          "directive \{name} is not a known CSP directive",
          "declare one of the standard fetch, document, and navigation directives",
        ),
      )
    }
    if seen.contains(name) {
      return Err(
        decl_error(
          "invalid_csp",
          "content security policy",
          "directive \{name} is declared twice",
          "declare each directive once",
        ),
      )
    }
    seen.push(name)
    if name == "upgrade-insecure-requests" {
      if !values.is_empty() {
        return Err(
          decl_error(
            "invalid_csp",
            "content security policy",
            "upgrade-insecure-requests takes no values",
            "declare it with an empty value list",
          ),
        )
      }
      continue
    }
    if values.is_empty() {
      return Err(
        decl_error(
          "invalid_csp",
          "content security policy",
          "directive \{name} declares no sources",
          "declare at least one source, or 'none'",
        ),
      )
    }
    for value in values {
      let lowered = value.to_lower()
      if lowered == "'unsafe-inline'" || lowered == "'unsafe-eval'" {
        return Err(
          decl_error(
            "invalid_csp",
            "content security policy",
            "directive \{name} declares \{value}",
            "inline script goes through the nonce seam; unsafe keywords are not declarable",
          ),
        )
      }
      if value.is_empty() ||
        value.any(fn(c) { c.is_control() || c == ';' || c == ' ' }) {
        return Err(
          decl_error(
            "invalid_csp",
            "content security policy",
            "source \{value} in directive \{name} is not a single source expression",
            "declare each source separately, without spaces or semicolons",
          ),
        )
      }
      if lowered.has_prefix("'nonce-") {
        return Err(
          decl_error(
            "invalid_csp",
            "content security policy",
            "directive \{name} declares a fixed nonce",
            "nonces are minted per dispatch by the nonce seam, never declared",
          ),
        )
      }
    }
    if values.length() > 1 &&
      values.any(fn(value) { value.to_lower() == "'none'" }) {
      return Err(
        decl_error(
          "invalid_csp",
          "content security policy",
          "directive \{name} combines 'none' with other sources",
          "declare 'none' alone or drop it",
        ),
      )
    }
  }
  Ok({
    directives: directives.map(fn(entry) {
      (entry.0.to_lower(), entry.1.copy())
    }),
  })
}

///|
/// The policy header value. With a nonce, script-src gains it; when
/// the declaration has no script-src, one is derived from
/// default-src plus the nonce so inline framework scripts work
/// without widening anything else.
pub fn CspDecl::policy(self : CspDecl, nonce~ : String? = None) -> String {
  let directives = self.directives.copy()
  match nonce {
    Some(value) => {
      let nonce_source = "'nonce-" + value + "'"
      let script_index = directives
        .mapi(fn(index, entry) { (index, entry) })
        .filter(fn(pair) { pair.1.0 == "script-src" })
        .first_or_none()
      match script_index {
        Some((index, entry)) => {
          let values = entry.1.copy()
          values.push(nonce_source)
          directives[index] = (entry.0, values)
        }
        None => {
          let defaults = match
            find_in(directives, fn(entry) { entry.0 == "default-src" }) {
            Some(entry) => entry.1.copy()
            None => ["'self'"]
          }
          defaults.push(nonce_source)
          directives.push(("script-src", defaults))
        }
      }
    }
    None => ()
  }
  directives
    .map(fn(entry) {
      if entry.1.is_empty() {
        entry.0
      } else {
        entry.0 + " " + entry.1.join(" ")
      }
    })
    .join("; ")
}
