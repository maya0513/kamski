///|
/// The halls example (SPEC R-07): the vertical slice through the
/// whole core. Public hall list and detail, login and logout with
/// session and CSRF cookies, booking creation under session plus
/// CSRF with declared 404/409 errors, and the caller's own booking
/// list — served by the runtime App with health, a static file,
/// middleware, and a server page that negotiates its title locale.
/// Seed accounts exist for the example and its tests only; the
/// session secret is supplied by the caller, never defaulted.
fn[T] must(result : Result[T, @validation.DeclarationError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort(error.message())
  }
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn obj(pairs : Array[(String, @json.Json)]) -> @json.Json {
  @validation.json_object(pairs)
}

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
priv struct Hall {
  id : String
  name : String
  capacity : Int32
}

///|
priv struct Booking {
  id : String
  hall_id : String
  user_id : String
  date : String
  slot : String
}

///|
fn seed_halls() -> Array[Hall] {
  [
    { id: "sakura", name: "Sakura Hall", capacity: 120 },
    { id: "umi", name: "Umi Hall", capacity: 40 },
    { id: "yama", name: "Yama Hall", capacity: 12 },
  ]
}

///|
fn hall_json(hall : Hall) -> @json.Json {
  obj([
    ("id", str(hall.id)),
    ("name", str(hall.name)),
    ("capacity", @json.Json::number(hall.capacity.to_double())),
  ])
}

///|
fn booking_json(booking : Booking) -> @json.Json {
  obj([
    ("id", str(booking.id)),
    ("hall_id", str(booking.hall_id)),
    ("date", str(booking.date)),
    ("slot", str(booking.slot)),
  ])
}

///|
fn string_schema() -> @validation.Schema {
  must(@validation.string_schema())
}

///|
fn hall_schema() -> @validation.Schema {
  must(
    @validation.object_schema([
      ("id", string_schema()),
      ("name", string_schema()),
      ("capacity", must(@validation.number_schema(int=true))),
    ]),
  )
}

///|
fn booking_schema() -> @validation.Schema {
  must(
    @validation.object_schema([
      ("id", string_schema()),
      ("hall_id", string_schema()),
      ("date", @validation.date_schema()),
      ("slot", string_schema()),
    ]),
  )
}

///|
fn error_schema() -> @validation.Schema {
  must(
    @validation.object_schema([("error", string_schema())]),
  )
}

///|
pub struct HallsApp {
  app : @runtime.App
}

///|
pub async fn HallsApp::dispatch(
  self : HallsApp,
  request : @core.Request,
  context : @backend.DispatchContext,
) -> @core.Response {
  self.app.dispatch(request, context)
}
