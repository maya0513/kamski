import type { LoadProps } from "@kamski-js/frontend";
import { allTags, tagPath } from "../../data.ts";

export const mode = "ssg";
export const title = "Tags — Field Notes";
export const meta = {
  description: "Every Field Notes tag, with the number of articles carrying it.",
};

export function load() {
  return { tags: allTags() };
}

export default function TagsIndex(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Tags</h1>
      <ul>
        {props.tags.map((summary) => (
          <li key={summary.tag}>
            <a href={tagPath(summary.tag)}>#{summary.tag}</a> — {summary.count}{" "}
            {summary.count === 1 ? "article" : "articles"}
          </li>
        ))}
      </ul>
    </main>
  );
}
