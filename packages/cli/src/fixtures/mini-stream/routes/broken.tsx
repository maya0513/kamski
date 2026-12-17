import { definePage, AsyncBoundary } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
streaming: true,
});

export default function Broken() {
  return (
    <>
      <h1>broken stream</h1>
      <AsyncBoundary
        errorFallback={<p>custom error display</p>}
        fallback={<p>loading custom</p>}
      >
        {() => Promise.reject(new Error("custom boom"))}
      </AsyncBoundary>
      <AsyncBoundary fallback={<p>loading default</p>}>
        {() => Promise.reject(new Error("default boom"))}
      </AsyncBoundary>
    </>
  );
}
