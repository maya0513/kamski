import { redirect, type LoadProps } from "@kamski-js/frontend";
import { hookStats, responseLog, type AppCtx } from "../kamski.server.ts";
import AdminActions from "../islands/AdminActions.tsx";

export const mode = "ssr";

export async function load({ ctx, request }: { ctx: AppCtx; request: Request }) {
  const session = await ctx.sessions.readSession(request);
  if (session === null) {
    return redirect("/login");
  }
  if (session.data.role !== "admin") {
    return redirect("/");
  }
  return {
    appraisals: ctx.appraisals.length,
    errors: hookStats.errors,
    log: [...responseLog],
    orders: ctx.orders.length,
    products: ctx.products.length,
    requests: hookStats.requests,
    responses: hookStats.responses,
    specimens: ctx.specimens.length,
    users: ctx.users.length,
  };
}

export default function Admin(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Admin dashboard</h1>
      <section>
        <h2>Collections</h2>
        <ul>
          <li>Specimens: {props.specimens}</li>
          <li>Products: {props.products}</li>
          <li>Users: {props.users}</li>
          <li>Orders: {props.orders}</li>
          <li>Appraisals: {props.appraisals}</li>
        </ul>
      </section>
      <section>
        <h2>Observation hooks</h2>
        <p>
          Requests seen: {props.requests}. Responses seen: {props.responses}. Errors seen:{" "}
          {props.errors}.
        </p>
        <ul>
          {props.log.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <AdminActions />
    </main>
  );
}
