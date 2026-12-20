import { readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { writeFileWithDirs } from "@kamski-js/core/node";
import { posixPath } from "./posix-path.ts";

export async function mergeStylesheets(args: {
  sources: readonly string[];
  target: string;
  remove?: readonly string[] | undefined;
}): Promise<boolean> {
  const contents = await Promise.all(
      args.sources.map(async (source) => {
        const content = await readFile(source, "utf8");
        return content;
      }),
    ),
    seen = new Set<string>(),
    parts: string[] = [];
  for (const content of contents) {
    if (content.trim().length > 0 && !seen.has(content)) {
      seen.add(content);
      parts.push(content.endsWith("\n") ? content : `${content}\n`);
    }
  }
  await Promise.all(
    (args.remove ?? [])
      .filter((file) => file !== args.target)
      .map(async (file) => {
        await rm(file, { force: true });
      }),
  );
  if (parts.length === 0) {
    await rm(args.target, { force: true });
    return false;
  }
  await writeFileWithDirs(args.target, parts.join(""));
  return true;
}

export async function collectBuildStylesheets(args: {
  clientCssFiles: readonly string[];
  outDir: string;
  outDirName: string;
  publicFiles: readonly string[];
  root: string;
  serverCssFiles: readonly string[];
  written: string[];
}): Promise<string[]> {
  const target = join(args.outDir, "assets", "client.css"),
    hasStylesheet = await mergeStylesheets({
      remove: args.clientCssFiles,
      sources: [...args.serverCssFiles, ...args.clientCssFiles],
      target,
    });
  for (const file of args.clientCssFiles) {
    if (file !== target) {
      const index = args.written.indexOf(posixPath(relative(args.root, file)));
      if (index !== -1) {
        args.written.splice(index, 1);
      }
    }
  }
  if (!hasStylesheet) {
    return [];
  }
  if (args.publicFiles.includes("assets/client.css")) {
    throw new Error(
      "public file assets/client.css collides with the stylesheet collected from CSS imports: rename the public file",
    );
  }
  const recorded = `${args.outDirName}/assets/client.css`;
  if (!args.written.includes(recorded)) {
    args.written.push(recorded);
  }
  return ["/assets/client.css"];
}
