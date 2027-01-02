import {
  definePage,
  pageHref,
  paginate,
  type PageProps,
  type LoadContext,
} from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "30s", on: "intent" },
  searchParams: v.object({
    page: v.default(v.coerce.number({ int: true, min: 1 }), 1),
    status: v.default(v.string(), ""),
  }),
  load({
    ctx,
    searchParams,
  }: LoadContext<AppCtx, string, Record<never, never>, { page: number; status: string }>) {
    const status = searchParams.status;
    const filtered =
      status === "" ? ctx.records : ctx.records.filter((record) => record.status === status);
    const result = paginate(filtered, { page: searchParams.page, perPage: PER_PAGE });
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
  const query = (target: number) =>
    pageHref(page, "/records", {
      searchParams:
        props.status === ""
          ? { page: String(target) }
          : { page: String(target), status: props.status },
    });
  return (
    <main>
      <h1>Records</h1>
      <p>
        {props.total} records, page {props.page} of {props.totalPages}. The same catalog is
        available from the paginated API.
      </p>
      <p>
        <a href={pageHref(page, "/records")}>All</a>{" "}
        <a href={pageHref(page, "/records", { searchParams: { status: "active" } })}>Active</a>{" "}
        <a href={pageHref(page, "/records", { searchParams: { status: "paused" } })}>Paused</a>{" "}
        <a href={pageHref(page, "/records", { searchParams: { status: "archived" } })}>Archived</a>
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
