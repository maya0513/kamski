import type { LayoutProps } from "@kamski-js/frontend";
import { localizedPath, locales, t, unlocalizedPath, type Locale } from "../.kamski/i18n.ts";

export default function SiteLayout(props: LayoutProps<Locale>) {
  const locale = props.locale;
  const path = unlocalizedPath(props.pathname);
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <link
        rel="alternate"
        type="application/rss+xml"
        title="Field Notes"
        href={localizedPath("/articles.xml", locale)}
      />
      <header>
        <p>
          <strong>Field Notes</strong>
        </p>
        <nav>
          <a href={localizedPath("/", locale)}>{t(locale, "home")}</a>{" "}
          <a href={localizedPath("/articles", locale)}>{t(locale, "articles")}</a>{" "}
          <a href={localizedPath("/tags", locale)}>{t(locale, "tags")}</a>{" "}
          <a href={localizedPath("/authors", locale)}>{t(locale, "authors")}</a>{" "}
          <a href={localizedPath("/search", locale)}>{t(locale, "search")}</a>{" "}
          <a href={localizedPath("/about", locale)}>{t(locale, "about")}</a>{" "}
          <a href={localizedPath("/articles.xml", locale)}>{t(locale, "rss")}</a>{" "}
          {locales
            .filter((other) => other !== locale)
            .map((other) => (
              <a key={other} href={localizedPath(path, other)} hrefLang={other}>
                {t(other, "languageName")}
              </a>
            ))}
        </nav>
      </header>
      {props.slots.aside === undefined ? null : <aside>{props.slots.aside}</aside>}
      {props.children}
      <footer>
        <p>{t(locale, "footer")}</p>
      </footer>
    </>
  );
}
