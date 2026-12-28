import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, sep } from "node:path";

export async function writeFileWithDirs(
  target: string,
  content: string | Uint8Array,
): Promise<void> {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  try {
    const existing = await readFile(target);
    if (existing.equals(bytes)) {
      return;
    }
  } catch {
    await mkdir(dirname(target), { recursive: true });
  }
  await writeFile(target, bytes);
}

export async function copyFileWithDirs(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

export function recordWritten(written: string[], root: string, targets: readonly string[]): void {
  for (const target of targets) {
    written.push(relative(root, target).split(sep).join("/"));
  }
}

export async function writeTrackedFile(args: {
  content: string | Uint8Array;
  root: string;
  target: string;
  written?: string[];
}): Promise<string> {
  await writeFileWithDirs(args.target, args.content);
  const recorded = relative(args.root, args.target).split(sep).join("/");
  args.written?.push(recorded);
  return recorded;
}
