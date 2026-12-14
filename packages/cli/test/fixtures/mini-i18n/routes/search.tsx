import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { t, type Locale } from "../.kamski/i18n.ts";

export const page = definePage({
render: "server",
sitemap: true,
cache: { tags: ["search"], ttlSeconds: 60, varyQuery: ["q"] },
load({ locale, request }: LoadContext<unknown, Locale>) {
  return { locale, query: new URL(request.url).searchParams.get("q") ?? "" };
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
