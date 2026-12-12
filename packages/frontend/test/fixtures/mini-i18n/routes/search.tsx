import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import { t, type Locale } from "../.kamski/i18n.ts";

export const mode = "ssr";
export const cache = { tags: ["search"], ttlSeconds: 60, varyQuery: ["q"] };

export function load({ locale, request }: LoadContext<unknown, Locale>) {
  return { locale, query: new URL(request.url).searchParams.get("q") ?? "" };
}

export default function Search(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>{t(props.locale, "search")}</h1>
      <p>{props.query}</p>
    </main>
  );
}
