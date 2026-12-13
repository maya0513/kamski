import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "static",
  load({ ctx }: LoadContext<AppCtx>) {
    return {
      activeRecords: ctx.records.filter((record) => record.status === "active").length,
      records: ctx.records.length,
      users: ctx.users.length,
    };
  },
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Admin Console</h1>
      <p>
        A fictional operations console with a public records API, signed-in account pages, and an
        administrator dashboard. Everything here is invented.
      </p>
      <ul>
        <li>Records: {props.records}</li>
        <li>Active records: {props.activeRecords}</li>
        <li>Users: {props.users}</li>
      </ul>
      <p>
        Start with the <a href="/records">records</a>, read the <a href="/api-docs">API guide</a>,
        or <a href="/login">sign in</a>.
      </p>
    </main>
  );
}
