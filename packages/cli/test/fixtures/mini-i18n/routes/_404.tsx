import { t } from "../.kamski/i18n.ts";

export default function NotFound(props: { locale: string }) {
  return (
    <main>
      <h1>{t(props.locale === "ja" ? "ja" : "en", "missing")}</h1>
    </main>
  );
}
