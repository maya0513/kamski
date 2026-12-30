import { defineCacheTag, definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { t, type Locale } from "#kamski/i18n";

export const page = definePage({
render: "server",
sitemap: true,
cache: { tags: [defineCacheTag("search")], ttlSeconds: 60, varyQuery: ["q"] },
searchParams: v.object({ q: v.default(v.string(), "") }),
load({ locale, searchParams }: LoadContext<unknown, Locale, Record<never, never>, { q: string }>) {
  return { locale, query: searchParams.q };
},
});

export default function Search(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "search")}</h1>
      <p>{props.query}</p>
    </main>
  );
}
