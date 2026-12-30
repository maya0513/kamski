import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { bookTag, booksTag } from "../server/cache-tags.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import { reserveBook } from "../server/circulation.ts";
import { reservationOutput, reservationView } from "../server/circulation-views.ts";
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
    invalidates: ({ input }) => [booksTag, bookTag.for({ slug: input.params.slug })],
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
    return reservationView(ctx.circulation, result.value.reservation, ctx.books);
  },
);
