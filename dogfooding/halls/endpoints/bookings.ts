import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { sessionRequirement } from "../server/auth.ts";
import { bookingsFor } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";

export const bookingOutput = v.object({
  date: v.string(),
  hallId: v.string(),
  id: v.string(),
  purpose: v.string(),
  slot: v.string(),
  status: v.union([v.literal("confirmed"), v.literal("cancelled")]),
});

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    method: "GET",
    output: v.object({ bookings: v.array(bookingOutput) }),
    path: "/api/bookings",
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => ({
    bookings: bookingsFor(ctx.bookings, session.data.userId),
  }),
);
