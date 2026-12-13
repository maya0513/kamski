import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  load({ ctx, request }: LoadContext<AppCtx>) {
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? "";
    const requested = Number(url.searchParams.get("page") ?? "1");
    const filtered =
      status === "" ? ctx.records : ctx.records.filter((record) => record.status === status);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
    const page =
      Number.isInteger(requested) && requested >= 1 ? Math.min(requested, totalPages) : 1;
    const start = (page - 1) * PER_PAGE;
    return {
      page,
      records: filtered.slice(start, start + PER_PAGE),
      status,
      total: filtered.length,
      totalPages,
    };
  },
});

const PER_PAGE = 20;

export default function Records(props: PageProps<typeof page>) {
  const query = (page: number) =>
    props.status === "" ? `/records?page=${page}` : `/records?status=${props.status}&page=${page}`;
  return (
    <main>
      <h1>Records</h1>
      <p>
        {props.total} records, page {props.page} of {props.totalPages}. The same catalog is
        available from the paginated API.
      </p>
      <p>
        <a href="/records">All</a> <a href="/records?status=active">Active</a>{" "}
        <a href="/records?status=paused">Paused</a> <a href="/records?status=archived">Archived</a>
      </p>
      <ul>
        {props.records.map((record) => (
          <li key={record.id}>
            <strong>{record.title}</strong> ({record.status}, owner {record.owner}, updated{" "}
            {record.updatedAt}) — {record.summary}
          </li>
        ))}
      </ul>
      <p>
        {props.page > 1 ? <a href={query(props.page - 1)}>Previous page</a> : null}{" "}
        {props.page < props.totalPages ? <a href={query(props.page + 1)}>Next page</a> : null}
      </p>
    </main>
  );
}
