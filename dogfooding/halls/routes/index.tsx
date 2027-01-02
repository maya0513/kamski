import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { localizedPath, t, type Locale } from "#kamski/i18n";
import { halls } from "../server/data.ts";

export const page = definePage({
  load: ({ locale }: LoadContext<unknown, Locale>) => ({ halls, locale }),
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  title: "Community Halls",
});

export default function Home(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <main>
      <h1>Community Halls</h1>
      <p>{t(locale, "homeIntro")}</p>
      <ul>
        {props.halls.map((hall) => (
          <li key={hall.id}>
            <a href={localizedPath(`/app/halls/${hall.id}`, locale)}>{hall.name}</a> —{" "}
            {t(locale, "capacity")} {hall.capacity}
          </li>
        ))}
      </ul>
    </main>
  );
}
