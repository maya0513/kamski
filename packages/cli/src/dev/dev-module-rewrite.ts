import { existsSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { toPosix } from "../build/shared.ts";

export function rewriteDevModuleImports(args: {
  code: string;
  islandsDir: string;
  root: string;
}): string {
  const rootPosix = toPosix(args.root);
  return args.code.replaceAll(
    /(\bfrom\s*|\bimport\s*\(?\s*|\bexport\s+default\s+)(["'])((?:\/|[A-Za-z]:[\\/])(?:[^"'\s]+))\2/gu,
    (match: string, prefix: string, quote: string, specifier: string) => {
      if (
        !/\.(?:tsx|ts|jsx|js|mts|mjs|cts|cjs|css|json|svg|png|jpg|jpeg|webp|avif|gif|md)(?:\?|$)/u.test(
          specifier,
        )
      ) {
        return match;
      }
      const [pathPart, ...queryParts] = specifier.split("?");
      const query = queryParts.length > 0 ? `?${queryParts.join("?")}` : "";
      let decoded: string | undefined;
      try {
        decoded = toPosix(decodeURIComponent(pathPart as string));
      } catch {
        return match;
      }
      let absolute: string | undefined;
      if (decoded === rootPosix || decoded.startsWith(`${rootPosix}/`)) {
        absolute = decoded;
      } else if (
        decoded.startsWith("/@") ||
        decoded.startsWith("/node_modules/") ||
        decoded.startsWith("/.kamski/") ||
        decoded.startsWith(`/${args.islandsDir}/`) ||
        decoded.startsWith("/assets/pages/")
      ) {
        return match;
      } else {
        absolute = join(args.root, decoded.slice(1));
      }
      const rel = relative(args.root, absolute);
      if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(absolute)) {
        return match;
      }
      const fsPath = `/@fs/${toPosix(absolute).replace(/^\//u, "")}${query}`;
      return `${prefix}${quote}${fsPath}${quote}`;
    },
  );
}
