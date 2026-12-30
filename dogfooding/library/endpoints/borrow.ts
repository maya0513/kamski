import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import { borrowBook } from "../server/circulation.ts";
import { loanOutput, loanView } from "../server/circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      404: v.object({ error: v.literal("book_not_found") }),
      409: v.object({
        error: v.union([
          v.literal("already_on_loan"),
          v.literal("loan_limit_reached"),
          v.literal("not_available"),
        ]),
      }),
    },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: loanOutput,
    path: "/api/books/[slug]/borrow",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = borrowBook(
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
    return loanView(result.value, ctx.books, ctx.today());
  },
);
