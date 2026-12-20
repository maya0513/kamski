import { definePage, redirect, type LoadContext, type PageProps } from "@kamski-js/frontend";
import AdminActions from "../islands/AdminActions.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, ctx, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    if (guard.session.data.role !== "admin") {
      return redirect("/");
    }
    return {
      activeRecords: ctx.records.filter((record) => record.status === "active").length,
      audit: [...ctx.auditLog].reverse().slice(0, 10),
      errors: ctx.hookStats.errors,
      log: [...ctx.responseLog],
      records: ctx.records.length,
      requests: ctx.hookStats.requests,
      responses: ctx.hookStats.responses,
      userList: ctx.users.map((user) => ({ email: user.email, id: user.id, role: user.role })),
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
      <section>
        <h2>Users and roles</h2>
        <ul>
          {props.userList.map((user) => (
            <li key={user.id}>
              {user.email} — {user.role}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Audit log</h2>
        {props.audit.length === 0 ? (
          <p>No audit entries yet.</p>
        ) : (
          <ul>
            {props.audit.map((entry) => (
              <li key={entry.id}>
                {entry.at} — {entry.actorId} ({entry.actorRole}) {entry.action} {entry.target}:{" "}
                {entry.detail}
              </li>
            ))}
          </ul>
        )}
        <p>
          <a href="/api/admin/audit/export">Download the audit log as CSV</a>
        </p>
      </section>
      <AdminActions />
    </main>
  );
}
