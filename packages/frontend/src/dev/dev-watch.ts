/**
 * Dev サーバの変更検出（dev.ts から分割）：ソース一式のスナップ
 * ショットを取り、差分の有無と種類（island の中身だけか構造的か）
 * を判定する。ポーリング間隔や再ビルドの制御は dev.ts 側にある。
 */
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { scanFiles } from "../build/build.ts";
import type { DevContext } from "./dev.ts";

export async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>(),
    dirs = [
      ctx.config.routesDir,
      ctx.config.islandsDir,
      ctx.config.endpointsDir,
      ctx.config.feedsDir,
      ctx.config.imagesDir,
    ],
    scanned = await Promise.all(
      dirs.map(async (dir) => {
        const files = await scanFiles(join(ctx.root, dir));
        return files.map((file) => join(ctx.root, dir, file));
      }),
    ),
    files = scanned.flat();
  const configFile = join(ctx.root, "kamski.config.ts");
  if (existsSync(configFile)) {
    files.push(configFile);
  }
  const serverFile = join(ctx.root, ctx.config.serverFile);
  if (existsSync(serverFile)) {
    files.push(serverFile);
  }
  await Promise.all(
    files.map(async (file) => {
      try {
        const info = await stat(file);
        snapshot.set(file, `${info.mtimeMs}:${info.size}`);
      } catch {
        // 走査と stat の間に消えたファイルは、次回のポーリングで差分になる。
      }
    }),
  );
  return snapshot;
}

export function snapshotsEqual(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, value] of a) {
    if (b.get(key) !== value) {
      return false;
    }
  }
  return true;
}

/**
 * 変更の分類。ファイルの増減や islands/ の外の変更は「構造的」で、
 * 再ビルド＋フルリロードになる。既存 island の中身だけの変更は
 * HMR が担うため、再読み込み通知なしの再ビルドになる。
 */
export function isIslandOnlyChange(
  before: Map<string, string>,
  after: Map<string, string>,
  islandsPrefix: string,
): boolean {
  if (before.size !== after.size) {
    return false;
  }
  let changed = false;
  for (const [key, value] of before) {
    if (after.get(key) !== value) {
      if (!key.startsWith(islandsPrefix)) {
        return false;
      }
      changed = true;
    }
  }
  return changed;
}
