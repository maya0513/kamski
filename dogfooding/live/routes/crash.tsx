import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
load(): never {
  throw new Error("the crash drill page always fails");
},
});

export default function CrashPage() {
  return (
    <main>
      <h1>Crash drill</h1>
      <p>This page is never rendered: its load always throws.</p>
    </main>
  );
}
