import { definePage } from "@kamski-js/frontend";

import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export const page = definePage({
  title: (props: { locale: Locale }): string => t(props.locale, "notFoundTitle"),
});

export default function NotFound(props: { locale: Locale }) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "notFoundHeading")}</h1>
      <p>{t(locale, "notFoundBody")}</p>
      <p>
        <a href={localizedPath("/articles", locale)}>{t(locale, "allArticles")}</a>{" "}
        <a href={localizedPath("/", locale)}>{t(locale, "returnHome")}</a>
      </p>
    </main>
  );
}
