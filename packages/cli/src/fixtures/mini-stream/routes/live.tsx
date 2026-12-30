import { definePage, AsyncBoundary } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import Note from "../islands/Note.tsx";
import { waitForGate } from "../server/gate.ts";

export const page = definePage({
render: "server",
streaming: true,
searchParams: v.object({ gate: v.optional(v.string()) }),
load({ searchParams }: { searchParams: { gate?: string } }) {
  return { gated: searchParams.gate !== undefined };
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
