import type { LayoutProps } from "@kamski-js/frontend";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export default function Layout(props: LayoutProps<Locale>) {
  const locale = props.locale;
  return (
    <>
      <nav>
        <a href={localizedPath("/", locale)}>{t(locale, "home")}</a>
        <a href={localizedPath("/search", locale)}>{t(locale, "search")}</a>
        <a href="/ja/">日本語</a>
        <a href="/">English</a>
      </nav>
      {props.children}
    </>
  );
}
