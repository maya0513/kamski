import { Image, Slot, type LoadProps } from "@kamski-js/frontend";
import { allTags, articlePath, authorSummaries, sortedArticles, tagPath } from "../data.ts";

export const mode = "ssg";
export const title = "Field Notes";
export const meta = {
  description: "Field Notes: slow observations of rivers, hills, wetlands, and orchards.",
};

export function load() {
  const all = sortedArticles();
  return {
    articles: all.slice(0, 3),
    authors: authorSummaries(),
    tags: allTags(),
    total: all.length,
  };
}

export default function Home(props: LoadProps<typeof load>) {
  return (
    <>
      <Slot name="aside">
        <p>
          Field note of the week: the orchard rows hold their frost longest where the hedge
          breaks the wind.
        </p>
      </Slot>
      <main>
        <h1>Field Notes</h1>
        <p>
          A fictional journal of slow landscape observation. We walk the same riverbanks, ridge lines,
          marshes, and orchards through the seasons, and write down what changes — and what stubbornly
          does not.
        </p>
        <Image alt="The valley below the ridge at first light" loading="eager" src="cover.png" />
        <section>
          <h2>Latest articles</h2>
          <ul>
            {props.articles.map((article) => (
              <li key={article.id}>
                <a href={articlePath(article)}>{article.data.title}</a> — {article.data.topic},{" "}
                {article.data.date}
                <br />
                {article.data.description}
              </li>
            ))}
          </ul>
          <p>
            {props.total} articles so far. <a href="/articles">Browse them all</a>,{" "}
            <a href="/search">search the notebook</a>, or subscribe via{" "}
            <a href="/articles.xml">the RSS feed</a>.
          </p>
          <p>
            Tags:{" "}
            {props.tags.map((summary) => (
              <span key={summary.tag}>
                <a href={tagPath(summary.tag)}>#{summary.tag}</a> ({summary.count}){" "}
              </span>
            ))}
          </p>
          <p>
            Written by {props.authors.map((summary) => summary.author.data.name).join(", ")}.{" "}
            <a href="/authors">Meet the authors</a>.
          </p>
        </section>
        <section>
          <h2>How we work</h2>
          <p>
            Every article starts as pencil notes taken on site, in weather. Nothing here is measured
            with anything fancier than a boot, a compass, and patience.
          </p>
          <Image alt="A well-worn field notebook" src="notebook.png" />
          </section>
      </main>
    </>
  );
}
