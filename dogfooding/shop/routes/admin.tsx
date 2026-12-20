import { definePage, redirect, type LoadContext, type PageProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";
import AdminActions from "../islands/AdminActions.tsx";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, ctx, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    const session = guard.session;
    if (session.data.role !== "admin") {
      return redirect("/");
    }
    return {
      coupons: await ctx.db.listCoupons(),
      orders: await ctx.db.countOrders(),
      products: ctx.products.length,
      stock: await ctx.db.stockLevels(),
      users: ctx.users.length,
    };
  },
});

export default function Admin(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Admin dashboard</h1>
      <section>
        <h2>Collections</h2>
        <ul>
          <li>Products: {props.products}</li>
          <li>Users: {props.users}</li>
          <li>Orders: {props.orders}</li>
        </ul>
        <h2>Stock</h2>
        <ul>
          {Object.entries(props.stock).map(([slug, qty]) => (
            <li key={slug}>
              {slug}: {qty}
            </li>
          ))}
        </ul>
        <h2>Coupons</h2>
        <ul>
          {props.coupons.map((coupon) => (
            <li key={coupon.code}>
              {coupon.code}: {coupon.percent}% off, {coupon.remaining} remaining
            </li>
          ))}
        </ul>
      </section>
      <AdminActions />
    </main>
  );
}
