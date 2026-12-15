import { definePage, AsyncBoundary } from "@kamski-js/frontend";
import Note from "../islands/Note.tsx";

export const page = definePage({
render: "server",
streaming: true,
});

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default function Live() {
  return (
    <>
      <h1>live stream</h1>
      <AsyncBoundary fallback={<p>loading slow</p>}>
        {async () => {
          await delay(500);
          return <p>slow content</p>;
        }}
      </AsyncBoundary>
      <AsyncBoundary fallback={<p>loading fast</p>}>
        {async () => {
          await delay(5);
          return (
            <>
              <p>fast content</p>
              <Note text="inside boundary" />
            </>
          );
        }}
      </AsyncBoundary>
    </>
  );
}
