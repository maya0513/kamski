import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { bookTag, booksTag } from "../server/cache-tags.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import { cancelReservation } from "../server/circulation.ts";
import { reservationOutput, reservationView } from "../server/circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      403: v.object({ error: v.literal("forbidden") }),
      404: v.object({ error: v.literal("reservation_not_found") }),
      409: v.object({ error: v.literal("reservation_not_open") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    invalidates: ({ result }) => [booksTag, bookTag.for({ slug: result.bookSlug })],
    method: "POST",
    output: reservationOutput,
    path: "/api/reservations/[id]/cancel",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = cancelReservation(
      ctx.circulation,
      session.data.userId,
      input.params.id,
      ctx.today(),
    );
    if (!result.ok) {
      return json(result.status, { error: result.error });
    }
    return reservationView(ctx.circulation, result.value, ctx.books);
  },
);
