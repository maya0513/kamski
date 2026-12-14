import { defineEndpoint, json, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { csrfRequirement, librarianRequirement, sessionRequirement } from "../auth.server.ts";
import { markLoanLost } from "../circulation.server.ts";
import { loanOutput, loanView } from "../circulation-views.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, librarianRequirement] },
    errors: {
      404: v.object({ error: v.literal("loan_not_found") }),
      409: v.object({ error: v.literal("loan_not_active") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: loanOutput,
    path: "/api/loans/[id]/lost",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const result = markLoanLost(ctx.circulation, input.params.id, ctx.today());
    if (!result.ok) {
      return json(result.status, { error: result.error });
    }
    await invalidatePageCache(["books", `book:${result.value.bookSlug}`]);
    return loanView(result.value, ctx.books, ctx.today());
  },
);
