import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import { allTags, tagPath } from "../../data.ts";
import { t, type Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";
export const title = (props: LoadProps<typeof load>): string => t(props.locale, "tagsTitle");
export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "tagsDescription"),
});

export function load({ locale }: LoadContext<unknown, Locale>) {
  return { locale, tags: allTags(locale) };
}

export default function TagsIndex(props: LoadProps<typeof load>) {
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
