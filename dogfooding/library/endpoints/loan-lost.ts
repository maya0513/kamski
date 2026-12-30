import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { csrfRequirement, librarianRequirement, sessionRequirement } from "../server/auth.ts";
import { markLoanLost } from "../server/circulation.ts";
import { loanOutput, loanView } from "../server/circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, librarianRequirement] },
    errors: {
      404: v.object({ error: v.literal("loan_not_found") }),
      409: v.object({ error: v.literal("loan_not_active") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    invalidates: [],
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
