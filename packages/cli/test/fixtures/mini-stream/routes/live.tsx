import { definePage, AsyncBoundary } from "@kamski-js/frontend";
import Note from "../islands/Note.tsx";
import { waitForGate } from "../server/gate.ts";

export const page = definePage({
render: "server",
streaming: true,
load({ searchParams }: { searchParams: URLSearchParams }) {
  return { gated: searchParams.has("gate") };
},
});

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default function Live(props: { gated: boolean }) {
  return (
    <>
      <h1>live stream</h1>
      <AsyncBoundary fallback={<p>loading slow</p>}>
        {async () => {
          await (props.gated ? waitForGate() : delay(500));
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
