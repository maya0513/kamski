import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { records: ctx.records };
}

export default function Records(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Records</h1>
      <p>Every console record, in the order the paginated API returns them.</p>
      <ul>
        {props.records.map((record) => (
          <li key={record.id}>
            <strong>{record.title}</strong> ({record.status}, owner {record.owner}, updated{" "}
            {record.updatedAt}) — {record.summary}
          </li>
        ))}
      </ul>
    </main>
  );
}
