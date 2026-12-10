import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { posts: ctx.posts };
}

export default function Home(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Photo Desk</h1>
      <p>
        The latest photos handed in at the desk. Sign in and submit your own frame for the editors
        to look at.
      </p>
      {props.posts.length === 0 ? (
        <p>No photos yet. The desk is empty.</p>
      ) : (
        <ul>
          {props.posts.map((post) => (
            <li key={post.id}>
              <h2>{post.title}</h2>
              {post.image !== null ? <Image alt={post.title} src={post.image} /> : null}
              {post.caption !== "" ? <p>{post.caption}</p> : null}
              <p>
                By {post.photographer}, handed in by {post.submittedBy} at {post.receivedAt}.{" "}
                {post.featured ? "Featured." : "Standard."}{" "}
                {post.editionSize === null ? "Open edition." : `Edition of ${post.editionSize}.`}{" "}
                {post.photoName} ({post.photoSize} bytes, {post.photoType}).
              </p>
            </li>
          ))}
        </ul>
      )}
      <p>
        <a href="/submit">Submit a photo</a>
      </p>
    </main>
  );
}
