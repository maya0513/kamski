import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { relativePosix, writeTextEnsured } from "./shared.ts";

export async function mergeStylesheets(args: {
  remove?: readonly string[] | undefined;
  sources: readonly string[];
  target: string;
}): Promise<boolean> {
  const contents: string[] = [];
  for (const source of args.sources) {
    let content: string | undefined;
    try {
      content = await readFile(source, "utf8");
    } catch {
      continue;
    }
    if (content.trim() === "" || contents.includes(content)) {
      continue;
    }
    contents.push(content);
  }
  for (const path of args.remove ?? []) {
    if (path !== args.target) {
      await rm(path, { force: true });
    }
  }
  if (contents.length === 0) {
    await rm(args.target, { force: true });
    return false;
  }
  const merged = contents
    .map((content) => (content.endsWith("\n") ? content : `${content}\n`))
    .join("");
  await writeTextEnsured(args.target, merged);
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
  const target = join(args.outDir, "assets", "client.css");
  const sources = [...args.serverCssFiles, ...args.clientCssFiles];
  if (args.publicFiles.includes("assets/client.css")) {
    for (const source of sources) {
      const content = await readFile(source, "utf8").catch(() => "");
      if (content.trim() !== "") {
        throw new Error(
          "public file assets/client.css collides with the stylesheet collected from CSS imports: rename the public file or remove the CSS imports",
        );
      }
    }
  }
  const remove = args.clientCssFiles.filter((file) => file !== target);
  const merged = await mergeStylesheets({ remove, sources, target });
  const recorded = relativePosix(args.root, target);
  if (!merged) {
    const index = args.written.indexOf(recorded);
    if (index !== -1) {
      args.written.splice(index, 1);
    }
    return [];
  }
  if (!args.written.includes(recorded)) {
    args.written.push(recorded);
  }
  return ["/assets/client.css"];
}
