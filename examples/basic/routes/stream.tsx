import { AsyncBoundary, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const prerender = false;

/**
 * ストリーミング SSR の例：streaming を宣言した実行時ページでは、
 * ページの外側と境界のフォールバックが先に流れ、境界の中身は
 * 解決した時点で差し替えチャンクとして届く。ページ自体は同期の
 * 純粋関数のままで、非同期は境界のタスクの中だけにある。
 * ストリーミングページは cache を宣言してもキャッシュされない。
 */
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
