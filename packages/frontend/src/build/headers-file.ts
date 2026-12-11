import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeTrackedFile } from "./write-file.ts";

const FRAMEWORK_RULES: readonly {
  pattern: string;
  headers: readonly (readonly [string, string])[];
}[] = [
  {
    pattern: "/*",
    headers: [
      ["Referrer-Policy", "same-origin"],
      ["X-Content-Type-Options", "nosniff"],
    ],
  },
  { pattern: "/*.html", headers: [["X-Frame-Options", "SAMEORIGIN"]] },
  { pattern: "/*.svg", headers: [["Content-Security-Policy", "sandbox"]] },
];

function userManagedHeaders(source: string): Set<string> {
  const names = new Set<string>();
  for (const line of source.split(/\r?\n/u)) {
    const match = /^\s+(?<name>[A-Za-z0-9-]+)\s*:/u.exec(line);
    if (match?.groups !== undefined) {
      names.add(String(match.groups.name).toLowerCase());
    }
  }
  return names;
}

export function staticHeadersSource(userSource: string | null): string {
  const user = userSource ?? "",
    managed = userManagedHeaders(user),
    blocks = FRAMEWORK_RULES.map((rule) => ({
      pattern: rule.pattern,
      headers: rule.headers.filter(([name]) => !managed.has(name.toLowerCase())),
    })).filter((rule) => rule.headers.length > 0);
  if (blocks.length === 0) {
    return user;
  }
  const lines = ["# kamski build が生成する静的アセット用ヘッダー。手で編集しない。"];
  for (const rule of blocks) {
    lines.push(rule.pattern);
    for (const [name, value] of rule.headers) {
      lines.push(`\t${name}: ${value}`);
    }
    lines.push("");
  }
  const framework = lines.join("\n");
  if (user.trim() === "") {
    return framework;
  }
  return `${framework}\n${user.endsWith("\n") ? user : `${user}\n`}`;
}

export async function writeStaticHeadersFile(args: {
  root: string;
  publicDir: string;
  outDir: string;
  written: string[];
}): Promise<void> {
  const userPath = join(args.root, args.publicDir, "_headers"),
    userSource = existsSync(userPath) ? await readFile(userPath, "utf8") : null;
  await writeTrackedFile({
    content: staticHeadersSource(userSource),
    root: args.root,
    target: join(args.outDir, "_headers"),
    written: userSource === null ? args.written : undefined,
  });
}
