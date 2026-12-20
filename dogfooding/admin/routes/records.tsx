import { definePage, paginate, type PageProps, type LoadContext } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  load({ ctx, searchParams }: LoadContext<AppCtx>) {
    const status = searchParams.get("status") ?? "";
    const requested = Number(searchParams.get("page") ?? "1");
    const filtered =
      status === "" ? ctx.records : ctx.records.filter((record) => record.status === status);
    const requestedPage = Number.isInteger(requested) && requested >= 1 ? requested : 1;
    const result = paginate(filtered, { page: requestedPage, perPage: PER_PAGE });
    const lastPage = Math.max(1, result.totalPages);
    const clamped =
      result.page > lastPage ? paginate(filtered, { page: lastPage, perPage: PER_PAGE }) : result;
    return {
      page: clamped.page,
      records: clamped.items,
      status,
      total: clamped.total,
      totalPages: lastPage,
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
