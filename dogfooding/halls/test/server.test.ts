import { describe, expect, it } from "vitest";
import {
  bookingsFor,
  cancelBooking,
  claimBooking,
  confirmedCount,
  findBooking,
  findHall,
  halls,
  hasConflict,
  seedBookings,
  type Booking,
} from "../server/data.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";
import { passwordHasher, verifyUserPassword } from "../server/passwords.ts";

describe("app config", () => {
  it("declares i18n, swap navigation, CSP and OpenAPI", () => {
    expect(config.title).toBe("Community Halls");
    expect(config.swapNavigation).toBe(true);
    expect(config.i18n?.locales).toEqual(["en", "ja"]);
    expect(config.csp).toEqual({
      directives: { "frame-ancestors": ["'none'"], "img-src": ["'self'", "data:"] },
    });
    expect(config.openapi?.title).toBe("Community Halls API");
  });
});

describe("createCtx", () => {
  it("copies the seed data so callers cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.halls).toHaveLength(3);
    expect(ctx.bookings).toHaveLength(2);
    expect(ctx.counters.nextBooking).toBe(3);
    const first = ctx.bookings[0];
    if (first === undefined) {
      throw new Error("expected a booking");
    }
    first.status = "cancelled";
    expect(seedBookings[0]?.status).toBe("confirmed");
    const hall = ctx.halls[0];
    if (hall === undefined) {
      throw new Error("expected a hall");
    }
    hall.equipment.push("projector");
    expect(halls[0]?.equipment).not.toContain("projector");
  });
});

describe("data helpers", () => {
  it("finds halls and bookings by owner", () => {
    expect(findHall(halls, "maple")?.name).toBe("Maple Hall");
    expect(findHall(halls, "teapot")).toBeUndefined();
    expect(bookingsFor(seedBookings, "mina")).toHaveLength(1);
    expect(findBooking(seedBookings, "booking-1", "mina")?.purpose).toBe("Neighborhood meeting");
    expect(findBooking(seedBookings, "booking-1", "ren")).toBeUndefined();
  });

  it("detects slot conflicts among confirmed bookings only", () => {
    expect(
      hasConflict(seedBookings, { date: "2027-01-09", hallId: "willow", slot: "morning" }),
    ).toBe(true);
    expect(
      hasConflict(seedBookings, { date: "2027-01-09", hallId: "willow", slot: "evening" }),
    ).toBe(false);
    const cancelled = seedBookings.map((booking) => ({ ...booking, status: "cancelled" as const }));
    expect(hasConflict(cancelled, { date: "2027-01-09", hallId: "willow", slot: "morning" })).toBe(
      false,
    );
    expect(confirmedCount(seedBookings)).toBe(2);
    expect(confirmedCount(cancelled)).toBe(0);
  });

  it("claims a free slot once and refuses the same slot without consuming an id", () => {
    const bookings: Booking[] = seedBookings.map((booking) => ({ ...booking }));
    const counters = { nextBooking: 3 };
    const request = {
      date: "2027-01-09",
      hallId: "willow",
      purpose: "Evening class",
      slot: "evening",
      userId: "ren",
    };
    const claimed = claimBooking(bookings, counters, request);
    expect(claimed).toMatchObject({ id: "booking-3", status: "confirmed" });
    expect(claimBooking(bookings, counters, { ...request, userId: "mina" })).toBeUndefined();
    expect(counters.nextBooking).toBe(4);
    expect(bookings.filter((booking) => booking.slot === "evening")).toHaveLength(1);
  });

  it("cancels only the owner's booking and frees the slot for a new claim", () => {
    const bookings: Booking[] = seedBookings.map((booking) => ({ ...booking }));
    const counters = { nextBooking: 3 };
    expect(cancelBooking(bookings, "booking-1", "ren")).toBeUndefined();
    expect(cancelBooking(bookings, "booking-99", "mina")).toBeUndefined();
    expect(cancelBooking(bookings, "booking-1", "mina")?.status).toBe("cancelled");
    expect(cancelBooking(bookings, "booking-1", "mina")?.status).toBe("cancelled");
    const reclaimed = claimBooking(bookings, counters, {
      date: "2027-01-09",
      hallId: "willow",
      purpose: "Replacement meeting",
      slot: "morning",
      userId: "ren",
    });
    expect(reclaimed).toMatchObject({ id: "booking-3", status: "confirmed" });
  });
});

describe("passwords", () => {
  it("verifies the seeded password and rejects others", async () => {
    const ctx = createCtx();
    const mina = ctx.users[0];
    if (mina === undefined) {
      throw new Error("expected a user");
    }
    expect(await passwordHasher.verify("willow-branch", mina.passwordHash)).toBe(true);
    expect(await passwordHasher.verify("cedar-bench", mina.passwordHash)).toBe(false);
    expect(await verifyUserPassword(mina.passwordHash, "willow-branch")).toBe(true);
    expect(await verifyUserPassword(undefined, "willow-branch")).toBe(false);
  });

  it("rejects malformed stored hashes", async () => {
    expect(await passwordHasher.verify("x", "plain")).toBe(false);
    expect(await passwordHasher.verify("x", "bcrypt$100000$c2FsdA$aGFzaA")).toBe(false);
    expect(await passwordHasher.verify("x", "pbkdf2-sha256$0$c2FsdA$aGFzaA")).toBe(false);
    expect(await passwordHasher.verify("x", "pbkdf2-sha256$1.5$c2FsdA$aGFzaA")).toBe(false);
    expect(await passwordHasher.verify("x", "pbkdf2-sha256$1000$!!!$aGFzaA")).toBe(false);
    expect(await passwordHasher.verify("x", "pbkdf2-sha256$1000$$aGFzaA")).toBe(false);
    expect(await passwordHasher.verify("x", "pbkdf2-sha256$1000$c2FsdA$")).toBe(false);
  });
});
