import { describe, expect, it } from "vitest";
import { call, makeApp, signIn } from "./test-helpers.ts";

describe("hall endpoints", () => {
  it("lists halls and reads one hall", async () => {
    const app = makeApp();
    const list = await call(app, "GET", "/api/halls");
    expect(list.status).toBe(200);
    const body = (await list.json()) as { halls: { id: string }[] };
    expect(body.halls.map((hall) => hall.id)).toEqual(["willow", "cedar", "maple"]);
    const one = await call(app, "GET", "/api/halls/cedar");
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ capacity: 12, name: "Cedar Room" });
  });

  it("answers a declared 404 for an unknown hall", async () => {
    const app = makeApp();
    const res = await call(app, "GET", "/api/halls/teapot");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "hall_not_found" });
  });
});

describe("session endpoints", () => {
  it("signs in with the seeded credentials and signs out", async () => {
    const app = makeApp();
    const {
      cookie,
      csrf,
      response: login,
    } = await signIn(app, "mina@halls.example", "willow-branch");
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual({ name: "Mina" });
    const bookings = await call(app, "GET", "/api/bookings");
    expect(bookings.status).toBe(200);
    const logout = await call(app, "POST", "/api/logout", { cookie, csrf });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const after = await call(app, "GET", "/api/bookings");
    expect(after.status).toBe(401);
  });

  it("rejects a wrong password and an unknown email the same way", async () => {
    const app = makeApp();
    const { response: wrong } = await signIn(app, "mina@halls.example", "cedar-bench");
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "invalid_credentials" });
    const { response: unknown } = await signIn(app, "nobody@halls.example", "willow-branch");
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual({ error: "invalid_credentials" });
  });

  it("requires a session for bookings", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/bookings")).status).toBe(401);
    expect((await call(app, "GET", "/api/bookings/booking-1")).status).toBe(401);
  });
});

describe("booking endpoints", () => {
  it("reads only the signed-in user's bookings", async () => {
    const app = makeApp();
    await signIn(app, "mina@halls.example", "willow-branch");
    const list = await call(app, "GET", "/api/bookings");
    const body = (await list.json()) as { bookings: { id: string }[] };
    expect(body.bookings.map((booking) => booking.id)).toEqual(["booking-1"]);
    const own = await call(app, "GET", "/api/bookings/booking-1");
    expect(own.status).toBe(200);
    const other = await call(app, "GET", "/api/bookings/booking-2");
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual({ error: "booking_not_found" });
  });

  it("creates a booking and rejects a taken slot", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signIn(app, "ren@halls.example", "cedar-bench");
    const created = await call(app, "POST", "/api/bookings", {
      body: { date: "2027-02-01", hallId: "maple", purpose: "Choir practice", slot: "evening" },
      cookie,
      csrf,
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "booking-3", status: "confirmed" });
    const clash = await call(app, "POST", "/api/bookings", {
      body: { date: "2027-01-09", hallId: "willow", purpose: "Another meeting", slot: "morning" },
      cookie,
      csrf,
    });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({ error: "slot_taken" });
  });

  it("rejects a booking date that does not exist on the calendar", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signIn(app, "ren@halls.example", "cedar-bench");
    const res = await call(app, "POST", "/api/bookings", {
      body: { date: "2027-02-29", hallId: "maple", purpose: "Choir practice", slot: "evening" },
      cookie,
      csrf,
    });
    expect(res.status).toBe(400);
    const leap = await call(app, "POST", "/api/bookings", {
      body: { date: "2028-02-29", hallId: "maple", purpose: "Choir practice", slot: "evening" },
      cookie,
      csrf,
    });
    expect(leap.status).toBe(201);
  });

  it("rejects a booking for an unknown hall", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signIn(app, "mina@halls.example", "willow-branch");
    const res = await call(app, "POST", "/api/bookings", {
      body: { date: "2027-02-01", hallId: "teapot", purpose: "Tea", slot: "morning" },
      cookie,
      csrf,
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "hall_not_found" });
  });

  it("cancels a booking and frees the slot", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signIn(app, "mina@halls.example", "willow-branch");
    const cancelled = await call(app, "POST", "/api/bookings/booking-1/cancel", { cookie, csrf });
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ status: "cancelled" });
    const rebooked = await call(app, "POST", "/api/bookings", {
      body: { date: "2027-01-09", hallId: "willow", purpose: "Rescheduled", slot: "morning" },
      cookie,
      csrf,
    });
    expect(rebooked.status).toBe(201);
    const missing = await call(app, "POST", "/api/bookings/booking-99/cancel", { cookie, csrf });
    expect(missing.status).toBe(404);
  });
});
