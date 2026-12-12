import type { LoadProps } from "@kamski-js/frontend";
import { authorPath, authorSummaries } from "../../data.ts";

export const mode = "ssg";
export const title = "Authors — Field Notes";
export const meta = {
  description: "The Field Notes authors and what each of them watches.",
};

export function load() {
  return { authors: authorSummaries() };
}

export default function AuthorsIndex(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Authors</h1>
      <ul>
        {props.authors.map((summary) => (
          <li key={summary.author.id}>
            <a href={authorPath(summary.author)}>{summary.author.data.name}</a> —{" "}
            {summary.author.data.beat}, {summary.count} articles
          </li>
        ))}
      </ul>
    </main>
  );
}
