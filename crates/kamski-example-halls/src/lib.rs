use std::sync::{Arc, Mutex};

use kamski_auth::{
    Clock, LoginConfig, LoginSuccess, LogoutConfig, SessionConfig, SessionManager,
    csrf_requirement, login_endpoint, login_rate_limit, logout_endpoint, session_requirement,
    session_requirement_store_scope,
};
use kamski_backend::{Endpoint, HandlerResult, Router};
use kamski_core::DeclarationError;
use kamski_stores::{MemoryRateLimitStore, MemorySessionStore, MemoryStore};
use kamski_validation::{Schema, Value, array, date, literal, number, object, string, union};
use serde_json::json;

struct User {
    id: &'static str,
    email: &'static str,
    name: &'static str,
    password: &'static str,
}

struct Hall {
    id: &'static str,
    name: &'static str,
    capacity: u64,
    equipment: &'static [&'static str],
}

const USERS: &[User] = &[
    User {
        id: "user-mina",
        email: "mina@example.com",
        name: "Mina",
        password: "correct",
    },
    User {
        id: "user-aya",
        email: "aya@example.com",
        name: "Aya",
        password: "correct-too",
    },
];

const HALLS: &[Hall] = &[
    Hall {
        id: "hall-1",
        name: "Community Hall",
        capacity: 80,
        equipment: &["projector", "piano"],
    },
    Hall {
        id: "hall-2",
        name: "Riverside Room",
        capacity: 30,
        equipment: &["whiteboard"],
    },
];

struct AppState {
    bookings: MemoryStore<Value>,
    claim_lock: Mutex<()>,
}

impl AppState {
    fn list_bookings(&self) -> Vec<Value> {
        self.bookings
            .get("bookings")
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default()
    }

    fn claim(&self, booking: Value) -> Option<Value> {
        let _guard = self.claim_lock.lock().unwrap();
        let mut bookings = self.list_bookings();
        let taken = bookings.iter().any(|existing| {
            existing["status"] == json!("confirmed")
                && existing["hallId"] == booking["hallId"]
                && existing["date"] == booking["date"]
                && existing["slot"] == booking["slot"]
        });
        if taken {
            return None;
        }
        let mut booking = booking;
        booking["id"] = json!(format!("booking-{}", bookings.len() + 1));
        bookings.push(booking.clone());
        self.bookings.set("bookings", Value::Array(bookings));
        Some(booking)
    }
}

fn booking_output() -> Schema {
    object(vec![
        ("id", string()),
        ("hallId", string()),
        ("date", string()),
        ("purpose", string()),
        ("slot", string()),
        (
            "status",
            union(vec![
                literal(json!("confirmed")),
                literal(json!("cancelled")),
            ]),
        ),
    ])
}

fn error_output(code: &str) -> Schema {
    object(vec![("error", literal(json!(code)))])
}

pub fn build_router() -> Result<Router, DeclarationError> {
    build_router_with_ttl(Some(3600))
}

pub fn build_router_with_ttl(ttl_seconds: Option<u64>) -> Result<Router, DeclarationError> {
    build_router_inner(ttl_seconds, None)
}

/// Build with an injected session clock, so expiry is testable
/// without sleeping.
pub fn build_router_with_clock(
    ttl_seconds: Option<u64>,
    clock: Clock,
) -> Result<Router, DeclarationError> {
    build_router_inner(ttl_seconds, Some(clock))
}

/// Adapts the auth clock seam to the store clock seam, so one
/// injected clock drives both session expiry and store expiry.
struct SharedClock(Clock);
impl kamski_stores::Clock for SharedClock {
    fn now_ms(&self) -> u64 {
        (self.0)()
    }
}

fn build_router_inner(
    ttl_seconds: Option<u64>,
    clock: Option<Clock>,
) -> Result<Router, DeclarationError> {
    let session_store = Arc::new(match &clock {
        Some(clock) => MemorySessionStore::with_clock(Arc::new(SharedClock(clock.clone()))),
        None => MemorySessionStore::new(),
    });
    let mut config = SessionConfig::new(
        b"example-halls-secret-key-0123456789abcdef".to_vec(),
        session_store,
    );
    config.cookie_name = "community_halls_session".to_string();
    config.ttl_seconds = ttl_seconds;
    config.clock = clock;
    let sessions = Arc::new(SessionManager::new(config)?);
    let state = Arc::new(AppState {
        bookings: MemoryStore::new(None)?,
        claim_lock: Mutex::new(()),
    });

    let mut router = Router::new();

    router.register(
        Endpoint::builder()
            .method("GET")
            .path("/api/halls")
            .public()
            .output(object(vec![(
                "halls",
                array(object(vec![
                    ("id", string()),
                    ("name", string()),
                    ("capacity", number()),
                    ("equipment", array(string())),
                ])),
            )]))
            .build(|_, _| {
                let halls: Vec<Value> = HALLS
                    .iter()
                    .map(|hall| {
                        json!({
                            "id": hall.id,
                            "name": hall.name,
                            "capacity": hall.capacity,
                            "equipment": hall.equipment,
                        })
                    })
                    .collect();
                HandlerResult::value(json!({ "halls": halls }))
            })?,
    )?;

    // Login/logout are the auth crate's endpoints: uniform 401,
    // the recommended email-keyed failure limit (5 per 900s,
    // cleared on success), destruction of any presented session,
    // and session + CSRF on logout.
    let mut login_config = LoginConfig::new(
        sessions.clone(),
        Arc::new(|attempt, _input| {
            let user = USERS
                .iter()
                .find(|user| user.email == attempt.email && user.password == attempt.password);
            Ok(user.map(|user| LoginSuccess {
                session_data: json!({ "userId": user.id, "name": user.name }),
                output: json!({ "name": user.name }),
            }))
        }),
        vec![login_rate_limit(Arc::new(MemoryRateLimitStore::new()))],
    );
    login_config.output = object(vec![("name", string())]);
    router.register(login_endpoint(login_config)?)?;

    let list_state = state.clone();
    router.register(
        Endpoint::builder()
            .method("GET")
            .path("/api/bookings")
            .requires(vec![Box::new(session_requirement(sessions.clone()))])
            .store_scopes(vec![session_requirement_store_scope(&sessions)])
            .output(object(vec![("bookings", array(booking_output()))]))
            .build(move |_, resolved| {
                let user_id = &resolved
                    .get("session")
                    .expect("session requirement resolved")["data"]["userId"];
                let bookings: Vec<Value> = list_state
                    .list_bookings()
                    .into_iter()
                    .filter(|booking| &booking["userId"] == user_id)
                    .collect();
                HandlerResult::value(json!({ "bookings": bookings }))
            })?,
    )?;

    let create_state = state.clone();
    router.register(
        Endpoint::builder()
            .method("POST")
            .path("/api/bookings")
            .requires(vec![
                Box::new(session_requirement(sessions.clone())),
                Box::new(csrf_requirement(sessions.clone())),
            ])
            .store_scopes(vec![session_requirement_store_scope(&sessions)])
            .body(object(vec![
                ("hallId", string().min_length(1)?),
                ("date", date()),
                ("purpose", string().min_length(1)?),
                (
                    "slot",
                    union(vec![
                        literal(json!("morning")),
                        literal(json!("afternoon")),
                        literal(json!("evening")),
                    ]),
                ),
            ]))
            .output(booking_output())
            .status(201)
            .error(404, error_output("hall_not_found"))
            .error(409, error_output("slot_taken"))
            .build(move |input, resolved| {
                let hall_id = input.body["hallId"].as_str().unwrap_or_default();
                if !HALLS.iter().any(|hall| hall.id == hall_id) {
                    return HandlerResult::error(404, json!({ "error": "hall_not_found" }));
                }
                let booking = json!({
                    "id": "",
                    "hallId": input.body["hallId"],
                    "userId": resolved.get("session").expect("session requirement resolved")["data"]["userId"],
                    "date": input.body["date"],
                    "purpose": input.body["purpose"],
                    "slot": input.body["slot"],
                    "status": "confirmed",
                });
                match create_state.claim(booking) {
                    Some(booking) => HandlerResult::value(booking),
                    None => HandlerResult::error(409, json!({ "error": "slot_taken" })),
                }
            })?,
    )?;

    router.register(logout_endpoint(LogoutConfig::new(sessions.clone()))?)?;

    Ok(router)
}
