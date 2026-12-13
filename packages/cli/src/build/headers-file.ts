import { join } from "node:path";
import { headersFileRules } from "@kamski-js/frontend/internal/build";
import { writeTrackedFile } from "@kamski-js/core/node";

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

export function staticHeadersSource(userSource: string | null, csp?: string): string {
  const user = userSource ?? "",
    managed = userManagedHeaders(user),
    blocks = headersFileRules(csp)
      .map((rule) => ({
        pattern: rule.pattern,
        headers: rule.headers.filter(([name]) => !managed.has(name.toLowerCase())),
      }))
      .filter((rule) => rule.headers.length > 0);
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
  csp?: string | undefined;
  root: string;
  outDir: string;
  userSource: string | null;
  written: string[];
}): Promise<void> {
  await writeTrackedFile({
    content: staticHeadersSource(args.userSource, args.csp),
    root: args.root,
    target: join(args.outDir, "_headers"),
    written: args.written,
  });
}
