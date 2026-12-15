import { existsSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

const DEV_MODULE_FILE =
  /\.(?:ts|tsx|js|jsx|mts|mjs|cjs|json|css|scss|sass|less|md|txt|png|jpg|jpeg|gif|svg|webp|avif|ico|woff|woff2|ttf|otf|mp4|webm|mp3|wav|pdf)$/u;
const DEV_MODULE_IMPORT =
  /\b(?:from\s*|import\s*\(?\s*|export\s+default\s+)["'](?:\/|[A-Za-z]:[\\/])[^"']+["']/gu;

function decodeOrNull(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function rewrittenSpecifier(args: {
  islandsDir: string;
  root: string;
  specifier: string;
}): string | null {
  const queryAt = args.specifier.indexOf("?"),
    bare = queryAt === -1 ? args.specifier : args.specifier.slice(0, queryAt),
    query = queryAt === -1 ? "" : args.specifier.slice(queryAt);
  if (!DEV_MODULE_FILE.test(bare)) {
    return null;
  }
  const decoded = decodeOrNull(bare);
  if (decoded === null) {
    return null;
  }
  const rootTarget = resolve(args.root, `.${decoded}`);
  let target: string | null = null;
  if (existsSync(rootTarget)) {
    target = rootTarget;
  } else if (isAbsolute(decoded) && existsSync(decoded)) {
    target = decoded;
  }
  if (target === null) {
    return null;
  }
  const relative = target.startsWith(`${args.root}${sep}`)
    ? target.slice(args.root.length + 1)
    : null;
  if (
    relative === null ||
    relative.split(sep).includes("node_modules") ||
    relative.startsWith(`.kamski${sep}`) ||
    relative.startsWith(`${args.islandsDir}${sep}`)
  ) {
    return null;
  }
  const posixTarget = target.split(sep).join("/");
  return `/@fs/${posixTarget.replace(/^\//u, "")}${query}`;
}

export function rewriteDevModuleImports(args: {
  code: string;
  islandsDir: string;
  root: string;
}): string {
  const parts: string[] = [];
  let last = 0;
  for (const match of args.code.matchAll(DEV_MODULE_IMPORT)) {
    const [text] = match,
      quoteAt = Math.max(text.indexOf('"'), text.indexOf("'")),
      quote = text.charAt(quoteAt),
      rewritten = rewrittenSpecifier({
        islandsDir: args.islandsDir,
        root: args.root,
        specifier: text.slice(quoteAt + 1, -1),
      });
    if (rewritten !== null) {
      parts.push(
        args.code.slice(last, match.index),
        `${text.slice(0, quoteAt + 1)}${rewritten}${quote}`,
      );
      last = match.index + text.length;
    }
  }
  parts.push(args.code.slice(last));
  return parts.join("");
}
