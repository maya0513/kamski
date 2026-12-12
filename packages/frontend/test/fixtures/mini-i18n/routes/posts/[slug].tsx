import { notFound, type LoadContext, type LoadProps, type StaticPathsContext } from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "../../.kamski/content.ts";
import type { Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";

export function getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return getCollection("posts", locale).map((post) => ({ params: { slug: post.id } }));
}

export function load({ locale, params }: LoadContext<unknown, Locale>) {
  const post = getEntry("posts", params.slug ?? "", locale);
  if (post === undefined) {
    return notFound();
  }
  return { author: resolveReference(post.data.author, locale), locale, post };
}

export default function Post(props: LoadProps<typeof load>) {
  return (
    <main>
      <p>by {props.author.data.name}</p>
      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />
    </main>
  );
}
