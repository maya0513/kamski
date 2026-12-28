import { definePage, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "#kamski/content";

export const page = definePage({
render: "static",
getStaticPaths() {
  return getCollection("posts").map((post) => ({ params: { slug: post.id } }));
},
load({ params }: LoadContext) {
  const post = getEntry("posts", params.slug ?? "");
  if (post === undefined) {
    return notFound();
  }
  return { author: resolveReference(post.data.author), post };
},
title: (props: { post: { data: { title: string } } }): string =>
  `${props.post.data.title} — mini-content`,
meta: (props: { author: { data: { name: string } } }) => ({
  description: `By ${props.author.data.name}`,
}),
});

export default function Post(props: PageProps<typeof page>) {
  return (
    <main>
      <p>
        by {props.author.data.name} ({props.author.data.role})
      </p>
      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />
    </main>
  );
}
