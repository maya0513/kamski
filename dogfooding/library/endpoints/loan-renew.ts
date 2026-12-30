import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import { renewLoan } from "../server/circulation.ts";
import { loanOutput, loanView } from "../server/circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      403: v.object({ error: v.literal("forbidden") }),
      404: v.object({ error: v.literal("loan_not_found") }),
      409: v.object({
        error: v.union([
          v.literal("loan_not_active"),
          v.literal("loan_overdue"),
          v.literal("renewal_limit_reached"),
          v.literal("reserved_by_another_member"),
        ]),
      }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: loanOutput,
    path: "/api/loans/[id]/renew",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = renewLoan(ctx.circulation, session.data.userId, input.params.id, ctx.today());
    if (!result.ok) {
      return json(result.status, { error: result.error });
    }
    await invalidatePageCache(["books", `book:${result.value.bookSlug}`]);
    return loanView(result.value, ctx.books, ctx.today());
  },
);
