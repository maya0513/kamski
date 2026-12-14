import { defineEndpoint, json, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../auth.server.ts";
import { reserveBook } from "../circulation.server.ts";
import { reservationOutput, reservationView } from "../circulation-views.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      404: v.object({ error: v.literal("book_not_found") }),
      409: v.object({
        error: v.union([
          v.literal("already_on_loan"),
          v.literal("already_reserved"),
          v.literal("reservation_limit_reached"),
          v.literal("available_to_borrow"),
        ]),
      }),
    },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: reservationOutput,
    path: "/api/books/[slug]/reserve",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = reserveBook(
      ctx.circulation,
      ctx.books,
      session.data.userId,
      input.params.slug,
      ctx.today(),
    );
    if (!result.ok) {
      return json(result.status, { error: result.error });
    }
    await invalidatePageCache(["books", `book:${input.params.slug}`]);
    return reservationView(ctx.circulation, result.value.reservation, ctx.books);
  },
);
