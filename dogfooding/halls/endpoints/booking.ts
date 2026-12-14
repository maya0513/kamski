import { defineEndpoint, json, v } from "@kamski-js/backend";
import { sessionRequirement } from "../auth.server.ts";
import { findBooking } from "../data.server.ts";
import type { AppCtx } from "../kamski.server.ts";
import { bookingOutput } from "./bookings.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    errors: { 404: v.object({ error: v.literal("booking_not_found") }) },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: bookingOutput,
    path: "/api/bookings/[id]",
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    const booking = findBooking(ctx.bookings, input.params.id, session.data.userId);
    if (booking === undefined) {
      return json(404, { error: "booking_not_found" });
    }
    return booking;
  },
);
