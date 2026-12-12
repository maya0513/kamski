import { endpoint, json, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../auth.ts";
import { borrowBook } from "../circulation.ts";
import { loanOutput, loanView } from "../circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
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
    await invalidatePageCache(["books"]);
    return loanView(result.value, ctx.books, ctx.today());
  },
);
