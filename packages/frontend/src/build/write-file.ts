import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export async function writeFileWithDirs(file: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

export async function copyFileWithDirs(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to);
}
