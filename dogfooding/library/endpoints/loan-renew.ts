import { endpoint, json, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../auth.ts";
import { renewLoan } from "../circulation.ts";
import { loanOutput, loanView } from "../circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: loanOutput,
    path: "/api/loans/[id]/renew",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = renewLoan(ctx.circulation, session.data.userId, input.params.id, ctx.today());
    if (!result.ok) {
      return json(result.status, { error: result.error });
    }
    await invalidatePageCache(["books"]);
    return loanView(result.value, ctx.books, ctx.today());
  },
);
