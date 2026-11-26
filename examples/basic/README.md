# examples/basic

kamski の完全なアプリ例。ホームページには island が1つあり、その props には境界を越えて直列化される `Date` と `Map` が含まれる。`/about` は island なし（JavaScript を一切配信しない）。`/blog/[slug]` は `getStaticPaths` で展開される動的ルート。ホームページは `meta` export で description を出し、Counter には children として静的コンテンツを渡している（props にはならない）。全ページは `routes/_layout.tsx` に包まれる。`routes/api/hello.ts` は静的エンドポイントで、ビルド時に実行されて `dist/api/hello` に JSON が出力される。`routes/_404.tsx` が404ページになり、`public/` のファイル（robots.txt）はそのまま配信される。

```sh
pnpm install   # リポジトリルートで
pnpm run build # -> dist/
pnpm run dev   # dev サーバ（変更を検出して再ビルドし、開いているページを再読み込みさせる）
```
