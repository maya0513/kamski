import { AsyncBoundary, Slot } from "@kamski-js/frontend";

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default function Home() {
  return (
    <>
      <h1>stream home</h1>
      <Slot name="side">
        <p>side note</p>
      </Slot>
      <AsyncBoundary fallback={<p>loading home</p>}>
        {async () => {
          await delay(5);
          return <p>home async content</p>;
        }}
      </AsyncBoundary>
    </>
  );
}
