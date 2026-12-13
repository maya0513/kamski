import type { LayoutProps } from "@kamski-js/frontend";
import { localizedPath, t, type Locale } from "../../.kamski/i18n.ts";

export default function AppLayout(props: LayoutProps<Locale>) {
  const locale = props.locale;
  return (
    <section>
      <nav aria-label="app">
        <a href={localizedPath("/app/halls", locale)}>{t(locale, "appHalls")}</a>{" "}
        <a href={localizedPath("/app/bookings", locale)}>{t(locale, "appBookings")}</a>
      </nav>
      {props.children}
    </section>
  );
}
