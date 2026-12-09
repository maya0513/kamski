import { requireSession, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";
import ProfileForm from "../islands/ProfileForm.tsx";

export const mode = "ssr";

export async function load({ ctx, request }: LoadContext<AppCtx>) {
  const guard = await requireSession(ctx.sessions, request, "/login");
  if (!guard.ok) {
    return guard.redirect;
  }
  const session = guard.session;
  const orders = ctx.orders.filter((order) => order.userId === session.data.userId);
  return { name: session.data.name, orders, role: session.data.role };
}

export default function Account(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Account</h1>
      <p>
        Signed in as {props.name} ({props.role}).
      </p>
      <ProfileForm name={props.name} />
      <section>
        <h2>Your orders</h2>
        {props.orders.length === 0 ? (
          <p>No orders yet.</p>
        ) : (
          <ul>
            {props.orders.map((order) => (
              <li key={order.id}>
                {order.id} — ¥{order.total} — {order.placedAt}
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
