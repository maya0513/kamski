import { Slot } from "@kamski-js/frontend";
import Counter from "../islands/Counter.tsx";

export const meta = { description: "kamski の基本例：island が1つあるホームページ" };

export default function Home() {
  return (
    <>
      <Slot name="header">
        <p>この行は、ページが layout の header へ渡した名前付きスロット。</p>
      </Slot>
      <main>
      <h1>kamski basic example</h1>
      <p>This page ships one island; everything else is static HTML.</p>
      <Counter
        initial={5}
        since={new Date("2026-11-26T00:00:00.000Z")}
        tags={new Map([["stack", "preact + signals"]])}
      >
        <p>
          この文章は island の children。props として渡らず、静的コンテンツとして SSR
          され、ハイドレーションの後もそのまま残る。
        </p>
      </Counter>
      </main>
    </>
  );
}
