import { definePage, type PageProps } from "@kamski-js/frontend";
import { getCollection } from "../.kamski/content.ts";

export const page = definePage({
render: "static",
load() {
  const posts = [...getCollection("posts")].sort((a, b) =>
    b.data.date.localeCompare(a.data.date),
  );
  return { posts };
},
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>mini-content home</h1>
      <ul>
        {props.posts.map((post) => (
          <li key={post.id}>
            <a href={`/posts/${post.id}`}>{post.data.title}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
