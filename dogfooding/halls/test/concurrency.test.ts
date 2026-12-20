import { describe, expect, it } from "vitest";
import { call, makeApp, signIn, type SignedIn, type TestApp } from "./test-helpers.ts";

interface BookingBody {
  id: string;
  status: string;
}

async function signInBoth(app: TestApp): Promise<SignedIn[]> {
  const mina = await signIn(app, "mina@halls.example", "willow-branch");
  const ren = await signIn(app, "ren@halls.example", "cedar-bench");
  return [mina, ren];
}

function create(
  app: TestApp,
  who: SignedIn,
  body: { date: string; hallId: string; purpose: string; slot: string },
): Promise<Response> {
  return call(app, "POST", "/api/bookings", { body, cookie: who.cookie, csrf: who.csrf });
}

function confirmedFor(app: TestApp, hallId: string, date: string, slot: string): number {
  return app.ctx.bookings.filter(
    (booking) =>
      booking.status === "confirmed" &&
      booking.hallId === hallId &&
      booking.date === date &&
      booking.slot === slot,
  ).length;
}

describe("concurrent booking requests", () => {
  it("confirms exactly one of many simultaneous requests for the same slot", async () => {
    const app = makeApp();
    const users = await signInBoth(app);
    const body = { date: "2027-03-01", hallId: "maple", purpose: "Choir", slot: "evening" };
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_unused, index) =>
        create(app, users[index % users.length] as SignedIn, body),
      ),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(19);
    for (const response of responses) {
      if (response.status === 409) {
        expect(await response.json()).toEqual({ error: "slot_taken" });
      }
    }
    expect(confirmedFor(app, "maple", "2027-03-01", "evening")).toBe(1);
    const ids = app.ctx.bookings.map((booking) => booking.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("confirms simultaneous requests for adjacent slots and neighbouring days", async () => {
    const app = makeApp();
    const users = await signInBoth(app);
    const bodies = [
      { date: "2027-03-02", hallId: "willow", purpose: "Morning", slot: "morning" },
      { date: "2027-03-02", hallId: "willow", purpose: "Afternoon", slot: "afternoon" },
      { date: "2027-03-02", hallId: "willow", purpose: "Evening", slot: "evening" },
      { date: "2027-03-03", hallId: "willow", purpose: "Next morning", slot: "morning" },
      { date: "2027-03-02", hallId: "cedar", purpose: "Other hall", slot: "morning" },
    ];
    const responses = await Promise.all(
      bodies.map((body, index) => create(app, users[index % users.length] as SignedIn, body)),
    );
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    const created = (await Promise.all(
      responses.map((response) => response.json()),
    )) as BookingBody[];
    expect(new Set(created.map((booking) => booking.id)).size).toBe(bodies.length);
    expect(created.every((booking) => booking.status === "confirmed")).toBe(true);
  });

  it("keeps one consistent outcome when a cancellation races a new booking", async () => {
    for (const cancelFirst of [true, false]) {
      const app = makeApp();
      const [mina, ren] = (await signInBoth(app)) as [SignedIn, SignedIn];
      const cancel = () =>
        call(app, "POST", "/api/bookings/booking-1/cancel", {
          cookie: mina.cookie,
          csrf: mina.csrf,
        });
      const rebook = () =>
        create(app, ren, {
          date: "2027-01-09",
          hallId: "willow",
          purpose: "Replacement meeting",
          slot: "morning",
        });
      const pair: [Response, Response] = cancelFirst
        ? await Promise.all([cancel(), rebook()])
        : await Promise.all([rebook(), cancel()]).then(([made, dropped]): [Response, Response] => [
            dropped,
            made,
          ]);
      const [cancelled, created] = pair;
      expect(cancelled.status).toBe(200);
      expect(await cancelled.json()).toMatchObject({ id: "booking-1", status: "cancelled" });
      expect([201, 409]).toContain(created.status);
      expect(confirmedFor(app, "willow", "2027-01-09", "morning")).toBe(
        created.status === 201 ? 1 : 0,
      );
      if (created.status === 409) {
        const retry = await rebook();
        expect(retry.status).toBe(201);
        expect(confirmedFor(app, "willow", "2027-01-09", "morning")).toBe(1);
      }
    }
  });

  it("treats simultaneous cancellations of one booking as one cancellation", async () => {
    const app = makeApp();
    const [mina] = (await signInBoth(app)) as [SignedIn, SignedIn];
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        call(app, "POST", "/api/bookings/booking-1/cancel", {
          cookie: mina.cookie,
          csrf: mina.csrf,
        }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    for (const response of responses) {
      expect(await response.json()).toMatchObject({ id: "booking-1", status: "cancelled" });
    }
    expect(confirmedFor(app, "willow", "2027-01-09", "morning")).toBe(0);
    const rebooked = await create(app, mina, {
      date: "2027-01-09",
      hallId: "willow",
      purpose: "Rescheduled",
      slot: "morning",
    });
    expect(rebooked.status).toBe(201);
    expect(confirmedFor(app, "willow", "2027-01-09", "morning")).toBe(1);
  });

  it("allocates unique ids across simultaneous bookings in distinct slots", async () => {
    const app = makeApp();
    const users = await signInBoth(app);
    const bodies = ["willow", "cedar", "maple"].flatMap((hallId) =>
      ["morning", "afternoon", "evening"].flatMap((slot) =>
        ["2027-03-04", "2027-03-05"].map((date) => ({
          date,
          hallId,
          purpose: `${hallId} ${slot}`,
          slot,
        })),
      ),
    );
    const responses = await Promise.all(
      bodies.map((body, index) => create(app, users[index % users.length] as SignedIn, body)),
    );
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const created = (await Promise.all(
      responses.map((response) => response.json()),
    )) as BookingBody[];
    const ids = created.map((booking) => booking.id).sort();
    expect(new Set(ids).size).toBe(bodies.length);
    expect(app.ctx.counters.nextBooking).toBe(3 + bodies.length);
  });
});
