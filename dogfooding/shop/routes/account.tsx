import { definePage, type LoadContext, type PageProps, redirect } from "@kamski-js/frontend";
import PasswordChangeForm from "../islands/PasswordChangeForm.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, ctx, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    const session = guard.session;
    const { orders, total } = await ctx.db.listOrders(session.data.userId, 1, 20);
    return { name: session.data.name, orders, role: session.data.role, total };
  },
});

export default function Account(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Account</h1>
      <p>
        Signed in as {props.name} ({props.role}).
      </p>
      <section>
        <h2>Change your password</h2>
        <PasswordChangeForm />
      </section>
      <section>
        <h2>Your orders</h2>
        {props.orders.length === 0 ? (
          <p>No orders yet.</p>
        ) : (
          <ul>
            {props.orders.map((order) => (
              <li key={order.id}>
                {order.id} — ¥{order.total} — {order.status} — {order.placedAt}
                {order.couponCode !== null
                  ? ` — coupon ${order.couponCode} (-¥${order.discount})`
                  : ""}
                <ul>
                  {order.lines.map((line) => (
                    <li key={line.productId}>
                      {line.name} × {line.qty}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
