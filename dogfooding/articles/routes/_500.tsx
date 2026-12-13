import { definePage } from "@kamski-js/frontend";

import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export const page = definePage({
  title: (props: { locale: Locale }): string => t(props.locale, "errorTitle"),
});

export default function ErrorPage(props: { locale: Locale }) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "errorHeading")}</h1>
      <p>{t(locale, "errorBody")}</p>
      <p>
        <a href={localizedPath("/", locale)}>{t(locale, "returnHome")}</a>
      </p>
    </main>
  );
}
