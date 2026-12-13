import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { getCollection } from "../../.kamski/content.ts";
import { localizedPath, t, type Locale } from "../../.kamski/i18n.ts";

export const page = definePage({
  load: ({ locale }: LoadContext<unknown, Locale>) => ({
    guides: getCollection("guides", locale).map((entry) => ({
      description: entry.data.description,
      id: entry.id,
      title: entry.data.title,
    })),
    locale,
  }),
  render: "static",
  title: (props) => t(props.locale, "guide"),
});

export default function GuideIndex(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "guide")}</h1>
      <ul>
        {props.guides.map((guide) => (
          <li key={guide.id}>
            <a href={localizedPath(`/guide/${guide.id}`, props.locale)}>{guide.title}</a> —{" "}
            {guide.description}
          </li>
        ))}
      </ul>
    </main>
  );
}
