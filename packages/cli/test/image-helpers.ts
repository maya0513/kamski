import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KamskiConfig } from "@kamski-js/frontend/internal";
import { generateImages } from "../src/build/image-generation.ts";

export const FAKE_TRANSFORMER = `
function parseSize(text) {
  const [width, height] = text.split("x").map(Number);
  return { height, width };
}
function blank(width, height) {
  return { data: new Uint8ClampedArray(width * height * 4), height, width };
}
export const transformer = {
  async decode(data) {
    await Promise.resolve();
    const { height, width } = parseSize(new TextDecoder().decode(data));
    return blank(width, height);
  },
  async encode(image, format, quality) {
    await Promise.resolve();
    return new TextEncoder().encode("enc:" + format + ":" + image.width + "x" + image.height + ":q" + quality);
  },
  async resize(image, targetWidth) {
    await Promise.resolve();
    return blank(targetWidth, Math.max(1, Math.round((image.height * targetWidth) / image.width)));
  },
};
`;

export async function makeImageApp(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-images-"));
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const target = join(root, rel);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, content);
    }),
  );
  return root;
}

export async function runGenerate(
  root: string,
  config: KamskiConfig,
): Promise<{ manifest: unknown; files: string[]; staging: string }> {
  const staging = join(root, ".kamski", "internal");
  const result = await generateImages({
    config,
    frameworkInternal: "/fw/internal.ts",
    manifestFile: join(staging, "images.ts"),
    root,
    stagingDir: staging,
  });
  return { files: result.files, manifest: result.manifest, staging };
}
