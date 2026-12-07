import { Image, Slot } from "@kamski-js/frontend";
import Counter from "../islands/Counter.tsx";
import EchoForm from "../islands/EchoForm.tsx";
import HealthCheck from "../islands/HealthCheck.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const meta = { description: "kamski の基本例：island が1つあるホームページ" };

/** 静的ページでも load はビルド時に具体パスごとに実行され、ctx を受け取る。 */
export function load({ ctx }: { ctx: AppCtx }) {
  return { siteName: ctx.siteName };
}

export default function Home(props: { siteName: string }) {
  return (
    <>
      <Slot name="header">
        <p>この行は、ページが layout の header へ渡した名前付きスロット。</p>
      </Slot>
      <main>
      <h1>kamski basic example</h1>
      <p>site: {props.siteName}（load が ctx から渡した）</p>
      <Image alt="グラデーションのヒーロー画像" loading="eager" src="hero.png" />
      <p>This page ships islands; everything else is static HTML.</p>
      <HealthCheck />
      <EchoForm />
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
