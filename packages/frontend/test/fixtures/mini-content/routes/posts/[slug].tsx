import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "../../.kamski/content.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return getCollection("posts").map((post) => ({ params: { slug: post.id } }));
}

export function load({ params }: LoadContext) {
  const post = getEntry("posts", params.slug ?? "");
  if (post === undefined) {
    return notFound();
  }
  return { author: resolveReference(post.data.author), post };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.post.data.title} — mini-content`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: `By ${props.author.data.name}`,
});

export default function Post(props: LoadProps<typeof load>) {
  return (
    <main>
      <p>
        by {props.author.data.name} ({props.author.data.role})
      </p>
      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />
    </main>
  );
}
