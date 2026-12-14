import { defineEndpoint, v } from "@kamski-js/backend";
import { sweepExpiredHolds } from "../circulation.server.ts";
import { loanOutput, loanView } from "../circulation-views.server.ts";
import { sessionRequirement } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    method: "GET",
    output: v.object({ items: v.array(loanOutput), total: v.number() }),
    path: "/api/my/loans",
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const items = ctx.circulation.loans
      .filter((loan) => loan.userId === session.data.userId)
      .map((loan) => loanView(loan, ctx.books, ctx.today()));
    return { items, total: items.length };
  },
);
