import { defineLayout, type LayoutProps } from "@kamski-js/frontend";
import { PageError, PageLoading, PageNotFound } from "../components/PageStates.tsx";
import { localizedPath, locales, t, unlocalizedPath, type Locale } from "../.kamski/i18n.ts";

export const layout = defineLayout<Locale>({
  error: PageError,
  loading: PageLoading,
  notFound: PageNotFound,
});

export default function SiteLayout(props: LayoutProps<Locale>) {
  const locale = props.locale;
  const path = unlocalizedPath(props.pathname);
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Community Halls</strong>
        </p>
        <nav>
          <a href={localizedPath("/", locale)}>{t(locale, "home")}</a>{" "}
          <a href={localizedPath("/guide", locale)}>{t(locale, "guide")}</a>{" "}
          <a href={localizedPath("/status", locale)}>{t(locale, "status")}</a>{" "}
          <a href={localizedPath("/app/halls", locale)}>{t(locale, "appHalls")}</a>{" "}
          <a href={localizedPath("/app/bookings", locale)}>{t(locale, "appBookings")}</a>{" "}
          <a href={localizedPath("/login", locale)}>{t(locale, "login")}</a>{" "}
          {locales
            .filter((other) => other !== locale)
            .map((other) => (
              <a key={other} href={localizedPath(path, other)} hrefLang={other}>
                {t(other, "languageName")}
              </a>
            ))}
        </nav>
      </header>
      {props.children}
      <footer>
        <p>{t(locale, "footer")}</p>
      </footer>
    </>
  );
}
