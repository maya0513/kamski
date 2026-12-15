import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, sep } from "node:path";

export async function writeFileWithDirs(file: string, content: string | Uint8Array): Promise<void> {
  const bytes = typeof content === "string" ? Buffer.from(content) : Buffer.from(content);
  const existing = await readFile(file).catch(() => null);
  if (existing?.equals(bytes) === true) {
    return;
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
}

export async function copyFileWithDirs(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to);
}

function recordedPath(root: string, target: string): string {
  return relative(root, target).split(sep).join("/");
}

export function recordWritten(written: string[], root: string, targets: readonly string[]): void {
  for (const target of targets) {
    written.push(recordedPath(root, target));
  }
}

export async function writeTrackedFile(args: {
  root: string;
  target: string;
  content: string | Uint8Array;
  written?: string[] | undefined;
}): Promise<string> {
  await writeFileWithDirs(args.target, args.content);
  const recorded = recordedPath(args.root, args.target);
  args.written?.push(recorded);
  return recorded;
}
