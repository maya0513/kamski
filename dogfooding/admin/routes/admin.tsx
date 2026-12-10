import { redirect, requireSession, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import AdminActions from "../islands/AdminActions.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export async function load({ ctx, request }: LoadContext<AppCtx>) {
  const guard = await requireSession(ctx.sessions, request, "/login");
  if (!guard.ok) {
    return guard.redirect;
  }
  if (guard.session.data.role !== "admin") {
    return redirect("/");
  }
  return {
    activeRecords: ctx.records.filter((record) => record.status === "active").length,
    errors: ctx.hookStats.errors,
    log: [...ctx.responseLog],
    records: ctx.records.length,
    requests: ctx.hookStats.requests,
    responses: ctx.hookStats.responses,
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
          <li>Records: {props.records}</li>
          <li>Active records: {props.activeRecords}</li>
          <li>Users: {props.users}</li>
        </ul>
      </section>
      <section>
        <h2>Observation hooks</h2>
        <p>
          Requests seen: {props.requests}. Responses seen: {props.responses}. Errors seen:{" "}
          {props.errors}.
        </p>
        <ul>
          {props.log.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      </section>
      <AdminActions />
    </main>
  );
}
