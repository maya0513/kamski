import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { sweepExpiredHolds } from "../server/circulation.ts";
import { loanOutput, loanView } from "../server/circulation-views.ts";
import { sessionRequirement } from "../server/auth.ts";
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
