import { AsyncBoundary, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

export const streaming = true;

export function load({ ctx }: { ctx: AppCtx }) {
  return { siteName: ctx.siteName };
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default function Stream(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>streaming page</h1>
      <p>site: {props.siteName}（load が ctx から渡した）</p>
      <AsyncBoundary fallback={<p>slow data を読み込み中…</p>}>
        {async () => {
          await delay(300);
          return <p>slow data の取得が完了した（境界の中だけが非同期）</p>;
        }}
      </AsyncBoundary>
      <AsyncBoundary fallback={<p>fast data を読み込み中…</p>}>
        {async () => {
          await delay(30);
          return <p>fast data の取得が完了した（解決順に差し替わる）</p>;
        }}
      </AsyncBoundary>
    </main>
  );
}
