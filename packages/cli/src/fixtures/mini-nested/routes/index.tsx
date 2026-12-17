import { definePage } from "@kamski-js/frontend";

import Frame from "../islands/Frame.tsx";
import Inner from "../islands/Inner.tsx";

export const page = definePage({
meta: { description: "nested home", image: "/og.png" },
});

export default function Home() {
  return (
    <main>
      <h1>nested home</h1>
      <Frame label="outer">
        <p>static child</p>
        <Inner note="nested" />
      </Frame>
    </main>
  );
}
