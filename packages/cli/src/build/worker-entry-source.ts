import type { KamskiConfig, StaticHeaderRule } from "@kamski-js/frontend/internal/build";
import { quotedPath } from "./posix-path.ts";

export function workerEntrySource(args: {
  frameworkCloudflare: string;
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entryModule?: string;
  feedPaths?: string[] | undefined;
  ogImageFontsBase64?: readonly string[] | undefined;
  staticHeaderRules?: readonly StaticHeaderRule[] | undefined;
}): string {
  const ogImage =
    args.ogImageFontsBase64 === undefined
      ? []
      : [
          'import * as ogResvg from "./og-resvg.mjs";',
          'import ogWasm from "./og-resvg.wasm";',
          `const ogFonts = ${JSON.stringify(args.ogImageFontsBase64)}.map((base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));`,
        ];
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { ${args.ogImageFontsBase64 === undefined ? "createWorker" : "createOgImageRenderer, createWorker"} } from ${quotedPath(args.frameworkCloudflare)};`,
    `import * as entry from ${JSON.stringify(args.entryModule ?? "../server/entry-server.js")};`,
    ...ogImage,
    "export default createWorker({",
    `  config: ${JSON.stringify(args.config)},`,
    "  entry,",
    `  feedPaths: ${JSON.stringify(args.feedPaths ?? [])},`,
    `  hasError: ${args.hasError},`,
    `  hasNotfound: ${args.hasNotfound},`,
    `  pages: ${JSON.stringify(args.pages)},`,
    ...(args.staticHeaderRules === undefined || args.staticHeaderRules.length === 0
      ? []
      : [`  staticHeaderRules: ${JSON.stringify(args.staticHeaderRules)},`]),
    ...(args.ogImageFontsBase64 === undefined
      ? []
      : [
          "  ogImageRenderer: createOgImageRenderer({ fonts: ogFonts, resvg: ogResvg, wasm: ogWasm }),",
        ]),
    "});",
    "",
  ].join("\n");
}
