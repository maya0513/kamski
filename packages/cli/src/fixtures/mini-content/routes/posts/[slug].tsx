import { definePage, notFound, type LoadContext } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import { getCollection, getEntry, resolveReference } from "#kamski/content";

export const page = definePage({
render: "static",
params: v.object({ slug: v.string() }),
getStaticPaths() {
  return getCollection("posts").map((post) => ({ params: { slug: post.id } }));
},
load({ params }: LoadContext<unknown, string, { slug: string }>) {
  const post = getEntry("posts", params.slug);
  if (post === undefined) {
    return notFound();
  }
  return { author: resolveReference(post.data.author), post };
},
title: (props: Record<string, unknown>): string =>
  `${(props.post as { data: { title: string } }).data.title} — mini-content`,
meta: (props: Record<string, unknown>) => ({
  description: `By ${(props.author as { data: { name: string } }).data.name}`,
}),
});

interface PostProps {
  author: { data: { name: string; role: string } };
  post: { html: string };
}

export default function Post(props: PostProps) {
  return (
    <main>
      <p>
        by {props.author.data.name} ({props.author.data.role})
      </p>
      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />
    </main>
  );
}
