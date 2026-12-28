///|
/// Builds the example. `password_iterations` exists so tests can
/// run the login flow quickly; production declarations leave it
/// unset and take the node transport default.
pub async fn halls_app(
  secret~ : Bytes,
  site~ : @core.SiteOrigin? = None,
  origin_scheme~ : String = "https",
  password_iterations~ : Int32? = None,
) -> Result[HallsApp, @validation.DeclarationError] {
  let site = match site {
    Some(site) => site
    None => must(@core.SiteOrigin::parse("https://example.com"))
  }
  let store = must(@stores.MemoryStore::new())
  let manager = match
    @auth.SessionManager::new(
      @auth.session_options(secret~),
      store,
    ) {
    Ok(manager) => manager
    Err(error) => return Err(error)
  }
  let hasher = match
    @auth.password_hasher(
      transport=Some(@auth.PasswordTransport::NodeTransport),
      iterations=password_iterations,
    ) {
    Ok(hasher) => hasher
    Err(error) => return Err(error)
  }
  // Seed accounts for the example: ren and sora, documented in the
  // README. Hashes are computed at build, never stored in source.
  let ren_hash = match hasher.hash("correct horse") {
    Ok(hash) => hash
    Err(failure) => abort(failure.message())
  }
  let sora_hash = match hasher.hash("another password") {
    Ok(hash) => hash
    Err(failure) => abort(failure.message())
  }
  let halls = seed_halls()
  let bookings : @ref.Ref[Array[Booking]] = @ref.Ref([])
  let counter : @ref.Ref[Int32] = @ref.Ref(0)
  let login = match
    @auth.login_endpoint(
      manager~,
      hasher~,
      find_account=fn(email) {
        match email {
          "ren@example.com" =>
            Some(
              @auth.login_account(
                user_id="ren",
                password_hash=Some(ren_hash),
                session_data=obj([
                  ("user_id", str("ren")),
                  ("principal", str("ren")),
                  ("email", str("ren@example.com")),
                ]),
              ),
            )
          "sora@example.com" =>
            Some(
              @auth.login_account(
                user_id="sora",
                password_hash=Some(sora_hash),
                session_data=obj([
                  ("user_id", str("sora")),
                  ("principal", str("sora")),
                  ("email", str("sora@example.com")),
                ]),
              ),
            )
          _ => None
        }
      },
      rate_limits=@auth.login_rate_limits(store),
    ) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let logout = match
    @auth.logout_endpoint(manager~, origin_scheme~) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let list_halls = match
    @backend.endpoint(
      method=@core.Method::Get,
      path="/api/halls",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(
        must(
          @validation.object_schema([
            (
              "halls",
              must(@validation.array_schema(hall_schema())),
            ),
          ]),
        ),
      ),
      auth=@backend.AuthDecl::Public,
      handler=fn(_) {
        @backend.json_response(
          obj([
            (
              "halls",
              @json.Json::array(halls.map(hall_json)),
            ),
          ]),
        )
      },
    ) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let hall_detail = match
    @backend.endpoint(
      method=@core.Method::Get,
      path="/api/halls/[id]",
      input=@backend.no_input(
        params=Some(
          must(
            @validation.object_schema([("id", string_schema())]),
          ),
        ),
      ),
      output=@backend.OutputDecl::JsonOutput(hall_schema()),
      auth=@backend.AuthDecl::Public,
      errors=[@backend.declared_error(404, error_schema())],
      handler=fn(context) {
        let id = json_string(
          @validation.json_field(context.params, "id"),
        ).unwrap_or("")
        match halls.filter(fn(hall) { hall.id == id }).first_or_none() {
          Some(hall) => @backend.json_response(hall_json(hall))
          None =>
            @backend.declared_error_response(
              404,
              obj([("error", str("hall_not_found"))]),
            )
        }
      },
    ) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let list_bookings = match
    @backend.endpoint(
      method=@core.Method::Get,
      path="/api/bookings",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(
        must(
          @validation.object_schema([
            (
              "bookings",
              must(@validation.array_schema(booking_schema())),
            ),
          ]),
        ),
      ),
      auth=@backend.AuthDecl::Requirements([
        @auth.session_requirement(manager),
      ]),
      handler=fn(context) {
        let principal = session_principal(context)
        @backend.json_response(
          obj([
            (
              "bookings",
              @json.Json::array(
                bookings.val
                  .filter(fn(booking) { booking.user_id == principal })
                  .map(booking_json),
              ),
            ),
          ]),
        )
      },
    ) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let create_booking = match
    @backend.endpoint(
      method=@core.Method::Post,
      path="/api/bookings",
      input=@backend.json_input(
        must(
          @validation.object_schema([
            ("hall_id", string_schema()),
            ("date", @validation.date_schema()),
            ("slot", string_schema()),
          ]),
        ),
      ),
      output=@backend.OutputDecl::JsonOutput(booking_schema()),
      auth=@backend.AuthDecl::Requirements([
        @auth.session_requirement(manager),
        @auth.csrf_requirement(manager, origin_scheme~),
      ]),
      status=201,
      errors=[
        @backend.declared_error(404, error_schema()),
        @backend.declared_error(409, error_schema()),
      ],
      handler=fn(context) {
        let hall_id = json_string(
          @validation.json_field(context.body, "hall_id"),
        ).unwrap_or("")
        let date = json_string(
          @validation.json_field(context.body, "date"),
        ).unwrap_or("")
        let slot = json_string(
          @validation.json_field(context.body, "slot"),
        ).unwrap_or("")
        if !halls.any(fn(hall) { hall.id == hall_id }) {
          return @backend.declared_error_response(
            404,
            obj([("error", str("hall_not_found"))]),
          )
        }
        let taken = bookings.val.any(fn(booking) {
          booking.hall_id == hall_id &&
          booking.date == date &&
          booking.slot == slot
        })
        if taken {
          return @backend.declared_error_response(
            409,
            obj([("error", str("slot_taken"))]),
          )
        }
        counter.val += 1
        let booking : Booking = {
          id: "booking-\{counter.val}",
          hall_id,
          user_id: session_principal(context),
          date,
          slot,
        }
        bookings.val.push(booking)
        @backend.json_response(booking_json(booking))
      },
    ) {
    Ok(endpoint) => endpoint
    Err(error) => return Err(error)
  }
  let router = match
    @backend.Router::new(
      [login, logout, list_halls, hall_detail, list_bookings, create_booking],
      site=Some(site),
    ) {
    Ok(router) => router
    Err(error) => return Err(error)
  }
  let catalog = must(
    @i18n.catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("title", "Community halls")]),
        ("ja", [("title", "地域のホール")]),
      ],
    ),
  )
  let home = must(
    @frontend.page_decl(
      path="/",
      render_mode=@frontend.RenderMode::ServerRender,
      load=fn(context) {
        let locale = catalog.negotiate(
          context.headers.get("accept-language"),
        )
        let title = must(
          catalog.format_message(locale.to_string(), "title"),
        )
        @frontend.props_result(obj([("title", str(title))]))
      },
      render=fn(context) {
        let title = json_string(
          @validation.json_field(context.props, "title"),
        ).unwrap_or("Community halls")
        Ok(
          must(
            @frontend.el(
              "main",
              children=[
                must(@frontend.el("h1", children=[@frontend.text(title)])),
                must(
                  @frontend.el(
                    "ul",
                    children=halls.map(fn(hall) {
                      must(
                        @frontend.el(
                          "li",
                          children=[@frontend.text(hall.name)],
                        ),
                      )
                    }),
                  ),
                ),
              ],
            ),
          ),
        )
      },
    ),
  )
  let front = must(@frontend.frontend(pages=[home], site=Some(site)))
  let resolver = must(
    @frontend.static_resolver(
      source=fn(path) {
        match path {
          "/robots.txt" =>
            Some(@frontend.static_file(@utf8.encode("User-agent: *\n")))
          _ => None
        }
      },
    ),
  )
  let builder = @runtime.app_builder()
  ignore(must(builder.router(router)))
  ignore(must(builder.frontend(front)))
  ignore(must(builder.static_files(resolver)))
  ignore(
    must(
      builder.health(
        must(@backend.health_decl(liveness_path=Some("/healthz"))),
      ),
    ),
  )
  ignore(must(builder.site(site)))
  builder.middleware(async fn(_, next) {
    let response = next()
    let headers = response.headers.entries()
    headers.push(("x-example", "halls"))
    must(
      @core.Response::new(
        status=response.status,
        headers=@core.Headers::new(headers),
        body=response.body,
      ),
    )
  })
  match builder.build() {
    Ok(app) => Ok({ app, })
    Err(error) => Err(error)
  }
}

///|
fn session_principal(context : @backend.HandlerContext) -> String {
  match @auth.resolved_session(context.resolved) {
    Some(session) =>
      json_string(@validation.json_field(session, "principal"))
        .unwrap_or("")
    None => ""
  }
}

///|
fn[T] Array::first_or_none(self : Array[T]) -> T? {
  if self.is_empty() {
    None
  } else {
    Some(self[0])
  }
}
