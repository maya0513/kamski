import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { t, type Locale } from "../.kamski/i18n.ts";

export const page = definePage({
  load: ({ locale }: LoadContext<unknown, Locale>) => ({ locale }),
  render: "static",
  title: (props) => t(props.locale, "errorHeading"),
});

export default function ErrorPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "errorHeading")}</h1>
      <p>{t(props.locale, "errorBody")}</p>
    </main>
  );
}
