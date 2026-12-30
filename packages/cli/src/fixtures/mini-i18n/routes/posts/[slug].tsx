import { definePage, notFound, type LoadContext, type StaticPathsContext, type PageProps } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { getCollection, getEntry, resolveReference } from "#kamski/content";
import type { Locale } from "#kamski/i18n";

export const page = definePage({
render: "static",
params: v.object({ slug: v.string() }),
getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return getCollection("posts", locale).map((post) => ({ params: { slug: post.id } }));
},
load({ locale, params }: LoadContext<unknown, Locale, { slug: string }>) {
  const post = getEntry("posts", params.slug, locale);
  if (post === undefined) {
    return notFound();
  }
  return { author: resolveReference(post.data.author, locale), locale, post };
},
});

export default function Post(props: PageProps<typeof page>) {
  return (
    <main>
      <p>by {props.author.data.name}</p>
      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />
    </main>
  );
}
