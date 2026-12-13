import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { allTags, tagPath } from "../../data.ts";
import { t, type Locale } from "../../.kamski/i18n.ts";

export const page = definePage({
  render: "static",
  title: (props): string => t(props.locale, "tagsTitle"),
  meta: (props) => ({
    description: t(props.locale, "tagsDescription"),
  }),
  load({ locale }: LoadContext<unknown, Locale>) {
    return { locale, tags: allTags(locale) };
  },
});

export default function TagsIndex(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "tags")}</h1>
      <ul>
        {props.tags.map((summary) => (
          <li key={summary.tag}>
            <a href={tagPath(summary.tag, locale)}>#{summary.tag}</a> —{" "}
            {t(locale, "articleCount", { count: summary.count })}
          </li>
        ))}
      </ul>
    </main>
  );
}
