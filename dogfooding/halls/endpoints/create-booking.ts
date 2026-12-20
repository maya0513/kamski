import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { claimBooking, findHall } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { bookingOutput } from "./bookings.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    errors: {
      404: v.object({ error: v.literal("hall_not_found") }),
      409: v.object({ error: v.literal("slot_taken") }),
    },
    input: {
      body: v.object({
        date: v.string({ pattern: /^\d{4}-\d{2}-\d{2}$/u }),
        hallId: v.string({ minLength: 1 }),
        purpose: v.string({ minLength: 1 }),
        slot: v.union([v.literal("morning"), v.literal("afternoon"), v.literal("evening")]),
      }),
    },
    method: "POST",
    output: bookingOutput,
    path: "/api/bookings",
    status: 201,
  },
  async (input, ctx: AppCtx, [session]) => {
    if (findHall(ctx.halls, input.body.hallId) === undefined) {
      return json(404, { error: "hall_not_found" });
    }
    const booking = claimBooking(ctx.bookings, ctx.counters, {
      ...input.body,
      userId: session.data.userId,
    });
    if (booking === undefined) {
      return json(409, { error: "slot_taken" });
    }
    await invalidatePageCache(["bookings"]);
    return { ...booking };
  },
);
