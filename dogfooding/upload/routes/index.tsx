import { definePage, Image, pageHref, type LoadContext, type PageProps } from "@kamski-js/frontend";
import ClientClock from "../islands/ClientClock.tsx";
import CompactDeskNote from "../islands/CompactDeskNote.tsx";
import DeskStats from "../islands/DeskStats.tsx";
import type { AppCtx } from "../kamski.server.ts";
import { page as loginPage } from "./login.tsx";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  load({ ctx }: LoadContext<AppCtx>) {
    return { posts: ctx.posts };
  },
});

export default function Home(props: PageProps<typeof page>) {
  const featured = props.posts.filter((post) => post.featured).length;
  const archiveBytes = props.posts.reduce((total, post) => total + BigInt(post.photoSize), 0n);
  return (
    <main>
      <h1>Photo Desk</h1>
      <p>
        The latest photos handed in at the desk. Sign in and submit your own frame for the editors
        to look at.
      </p>
      <ClientClock />
      {props.posts.length === 0 ? (
        <p>No photos yet. The desk is empty.</p>
      ) : (
        <ul>
          {props.posts.map((post) => (
            <li key={post.id}>
              <h2>{post.title}</h2>
              {post.image !== null ? (
                <Image
                  alt={post.title}
                  sizes="(max-width: 700px) 100vw, 640px"
                  src={post.image}
                  widths={[320, 640, 960]}
                />
              ) : (
                <img
                  alt={`Thumbnail card for ${post.title}`}
                  height={post.thumbnailHeight}
                  src={`/api/thumbnail/${post.id}`}
                  width={post.thumbnailWidth}
                />
              )}
              {post.caption !== "" ? <p>{post.caption}</p> : null}
              <p>
                By {post.photographer}, handed in by {post.submittedBy} at {post.receivedAt}.{" "}
                {post.featured ? "Featured." : "Standard."}{" "}
                {post.editionSize === null ? "Open edition." : `Edition of ${post.editionSize}.`}{" "}
                {post.photoName} ({post.photoSize} bytes, {post.photoType}, {post.width}×
                {post.height}; thumbnail {post.thumbnailWidth}×{post.thumbnailHeight}).
                {post.batchId === null ? "" : ` Part of ${post.batchId}.`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <DeskStats
        archiveBytes={archiveBytes}
        counts={
          new Map([
            ["photos on the desk", props.posts.length],
            ["featured", featured],
          ])
        }
        formats={new Set(["image/png", "image/jpeg"])}
        openedAt={new Date("2026-11-01T09:00:00.000Z")}
      />
      <CompactDeskNote />
      <p>
        <a href="/submit">Submit a photo</a>{" "}
        <a href={pageHref(loginPage, "/login", { searchParams: { next: "/submit" } })}>
          Sign in to submit
        </a>
      </p>
    </main>
  );
}
