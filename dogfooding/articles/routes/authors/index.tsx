import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import { authorPath, authorSummaries } from "../../data.ts";
import { t, type Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";
export const title = (props: LoadProps<typeof load>): string => t(props.locale, "authorsTitle");
export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "authorsDescription"),
});

export function load({ locale }: LoadContext<unknown, Locale>) {
  return { authors: authorSummaries(locale), locale };
}

export default function AuthorsIndex(props: LoadProps<typeof load>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "authors")}</h1>
      <ul>
        {props.authors.map((summary) => (
          <li key={summary.author.id}>
            <a href={authorPath(summary.author, locale)}>{summary.author.data.name}</a> —{" "}
            {summary.author.data.beat},{" "}
            {t(locale, "articleCount", { count: summary.count })}
          </li>
        ))}
      </ul>
    </main>
  );
}
