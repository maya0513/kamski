import type { LoadProps } from "@kamski-js/frontend";
import { getCollection } from "../.kamski/content.ts";

export const mode = "ssg";

export function load() {
  const posts = [...getCollection("posts")].sort((a, b) =>
    b.data.date.localeCompare(a.data.date),
  );
  return { posts };
}

export default function Home(props: LoadProps<typeof load>) {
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
