import { defineLayout, type LayoutProps } from "@kamski-js/frontend";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const layout = defineLayout<Locale>({
  error: (props) => (
    <main>
      <p role="alert">{t(props.locale, "page.loadFailed")}</p>
      <button onClick={props.retry} type="button">
        {t(props.locale, "page.retry")}
      </button>
    </main>
  ),
  loading: (props) => (
    <main>
      <p role="status">{t(props.locale, "page.loading")}</p>
    </main>
  ),
  notFound: (props) => (
    <main>
      <h1>{t(props.locale, "page.notFound")}</h1>
    </main>
  ),
});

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
