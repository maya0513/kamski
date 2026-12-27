import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { imageWorkerCount, imageWorkerUrl, runWorkerPool } from "./build/image-pool.ts";
import { runImageWorkerTask } from "./build/image-variants.ts";
import { FAKE_TRANSFORMER, makeImageApp, runGenerate } from "./image.test-helpers.ts";

async function makePngApp(names: string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-images-worker-"));
  await mkdir(join(root, "images"), { recursive: true });
  const png = await readFile(new URL("fixtures/mini-media/images/hero.png", import.meta.url));
  await Promise.all(names.map(async (name) => writeFile(join(root, "images", name), png)));
  return root;
}

describe("generateImages with worker parallelism", () => {
  it("converts several uncached images through workers", async () => {
    const root = await makePngApp(["a.png", "b.png", "c.png", "d.png"]);
    const { files, manifest, staging } = await runGenerate(
      root,
      resolveConfig({ images: { widths: [4] } }),
    );
    expect(Object.keys(manifest as object).toSorted()).toEqual([
      "a.png",
      "b.png",
      "c.png",
      "d.png",
    ]);
    for (const name of ["a", "b", "c", "d"]) {
      expect(files).toContain(`images/${name}-4w.webp`);
      expect(existsSync(join(staging, "images", `${name}-4w.webp`))).toBe(true);
      expect(existsSync(join(staging, "images", `${name}.png`))).toBe(true);
    }
  });

  it("reports a corrupt image among several", async () => {
    const root = await makePngApp(["a.png", "b.png"]);
    await writeFile(join(root, "images", "broken.png"), "not a png");
    await expect(runGenerate(root, resolveConfig({ images: { widths: [4] } }))).rejects.toThrow();
  });

  it("converts a single image in process", async () => {
    const root = await makePngApp(["only.png"]);
    const { files } = await runGenerate(root, resolveConfig({ images: { widths: [4] } }));
    expect(files).toContain("images/only-4w.webp");
  });
});

it("runs one image task directly", async () => {
  const root = await makePngApp(["hero.png"]);
  const stagingDir = join(root, "staging");
  const generated = await runImageWorkerTask({
    file: "hero.png",
    format: "png",
    formats: ["avif", "webp"],
    quality: 80,
    sourcePath: join(root, "images", "hero.png"),
    stagingDir,
    transformerPath: null,
    widths: [4],
  });
  expect(generated.files).toContain("images/hero-4w.webp");
  expect(generated.files).toContain("images/hero-4w.avif");
  expect(generated.entry.width).toBeGreaterThan(4);
  expect(existsSync(join(stagingDir, "images", "hero-4w.webp"))).toBe(true);
});

describe("image worker pool", () => {
  it("resolves the worker entry and bounds the worker count", () => {
    expect(imageWorkerUrl()).not.toBeNull();
    expect(imageWorkerCount(1)).toBe(1);
    expect(imageWorkerCount(1000)).toBeGreaterThan(1);
    expect(imageWorkerCount(1000)).toBeLessThanOrEqual(8);
  });

  it("runs tasks across workers and keeps result order", async () => {
    const root = await makeImageApp({
      "echo-worker.mjs":
        'import { parentPort } from "node:worker_threads";\n' +
        'parentPort.on("message", (task) => {\n' +
        "  parentPort.postMessage({ ok: true, value: task * 2 });\n" +
        "});\n",
    });
    const workerUrl = pathToFileURL(join(root, "echo-worker.mjs"));
    const results = await runWorkerPool<number>({
      tasks: [1, 2, 3, 4, 5],
      workerCount: 2,
      workerUrl,
    });
    expect(results).toEqual([2, 4, 6, 8, 10]);
  });

  it("surfaces a task failure reported by the worker", async () => {
    const root = await makeImageApp({
      "fail-worker.mjs":
        'import { parentPort } from "node:worker_threads";\n' +
        'parentPort.on("message", () => {\n' +
        '  parentPort.postMessage({ message: "conversion failed", ok: false });\n' +
        "});\n",
    });
    const workerUrl = pathToFileURL(join(root, "fail-worker.mjs"));
    await expect(
      runWorkerPool<number>({
        tasks: [1],
        workerCount: 1,
        workerUrl,
      }),
    ).rejects.toThrow("conversion failed");
  });

  it("surfaces a worker that throws while loading", async () => {
    const root = await makeImageApp({
      "throw-worker.mjs": 'throw new Error("worker load failed");\n',
    });
    const workerUrl = pathToFileURL(join(root, "throw-worker.mjs"));
    await expect(
      runWorkerPool<number>({
        tasks: [1],
        workerCount: 1,
        workerUrl,
      }),
    ).rejects.toThrow("worker load failed");
  });

  it("surfaces a worker that exits before answering", async () => {
    const root = await makeImageApp({
      "exit-worker.mjs":
        'import { parentPort } from "node:worker_threads";\n' +
        'parentPort.on("message", () => {\n' +
        "  process.exit(3);\n" +
        "});\n",
    });
    const workerUrl = pathToFileURL(join(root, "exit-worker.mjs"));
    await expect(
      runWorkerPool<number>({
        tasks: [1],
        workerCount: 1,
        workerUrl,
      }),
    ).rejects.toThrow("image worker exited with code 3");
  });

  it("resolves the worker entry in the built layout", async () => {
    const root = await makeImageApp({
      "build/image-worker.js": "",
      "pool.js": "",
    });
    const url = imageWorkerUrl(pathToFileURL(join(root, "pool.js")));
    expect(url?.pathname.endsWith("/build/image-worker.js")).toBe(true);
    const empty = await makeImageApp({ "pool.js": "" });
    const emptyPoolUrl = pathToFileURL(join(empty, "pool.js"));
    expect(imageWorkerUrl(emptyPoolUrl)).toBeNull();
  });

  it("starts only the requested workers and terminates them", async () => {
    const root = await makeImageApp({});
    const startFile = join(root, "starts.txt");
    const tickFile = join(root, "ticks.txt");
    await writeFile(
      join(root, "counting-worker.mjs"),
      'import { appendFileSync } from "node:fs";\n' +
        'import { parentPort } from "node:worker_threads";\n' +
        `appendFileSync(${JSON.stringify(startFile)}, "start\\n");\n` +
        `appendFileSync(${JSON.stringify(tickFile)}, "tick\\n");\n` +
        `setInterval(() => appendFileSync(${JSON.stringify(tickFile)}, "tick\\n"), 5);\n` +
        'parentPort.on("message", (task) => {\n' +
        "  parentPort.postMessage({ ok: true, value: task * 2 });\n" +
        "});\n",
    );
    const results = await runWorkerPool<number>({
      tasks: [1, 2],
      workerCount: 1,
      workerUrl: pathToFileURL(join(root, "counting-worker.mjs")),
    });
    expect(results).toEqual([2, 4]);
    expect((await readFile(startFile, "utf8")).trim().split("\n")).toHaveLength(1);
    await new Promise((resolve) => {
      setTimeout(resolve, 30);
    });
    const ticks = await readFile(tickFile, "utf8");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(await readFile(tickFile, "utf8")).toBe(ticks);
  });
});

const MARKER_TRANSFORMER = `
import { threadId } from "node:worker_threads";
function blank(width, height) {
  return { data: new Uint8ClampedArray(width * height * 4), height, width };
}
export const transformer = {
  async decode(data) {
    await Promise.resolve();
    const [width, height] = new TextDecoder().decode(data).split("x").map(Number);
    return blank(width, height);
  },
  async encode(image, format, quality) {
    await Promise.resolve();
    return new TextEncoder().encode(
      "enc:" + format + ":" + image.width + "x" + image.height + ":q" + quality +
        ":p" + process.pid + ":t" + threadId,
    );
  },
  async resize(image, targetWidth) {
    await Promise.resolve();
    return blank(targetWidth, Math.max(1, Math.round((image.height * targetWidth) / image.width)));
  },
};
`;

describe("generateImages with a custom transformer in workers", () => {
  it("converts several images across worker threads with the declared transformer", async () => {
    const root = await makeImageApp({
      "marker-transformer.ts": MARKER_TRANSFORMER,
      "images/a.png": "100x50",
      "images/b.png": "100x50",
      "images/c.png": "100x50",
      "images/d.png": "100x50",
    });
    const config = resolveConfig({
      images: { transformer: "marker-transformer.ts", widths: [50] },
    });
    const { files, manifest, staging } = await runGenerate(root, config);
    expect(Object.keys(manifest as object).toSorted()).toEqual([
      "a.png",
      "b.png",
      "c.png",
      "d.png",
    ]);
    const names = ["a", "b", "c", "d"];
    const variants = await Promise.all(
      names.map(async (name) => readFile(join(staging, "images", `${name}-50w.webp`), "utf8")),
    );
    const threadIds = new Set<number>();
    for (const [index, variant] of variants.entries()) {
      expect(files).toContain(`images/${names[index]}-50w.webp`);
      const match = /^enc:webp:50x25:q80:p(?<pid>\d+):t(?<thread>\d+)$/u.exec(variant);
      expect(match).not.toBeNull();
      expect(Number(match?.groups?.pid)).toBe(process.pid);
      threadIds.add(Number(match?.groups?.thread));
    }
    expect(threadIds.has(0)).toBe(false);
    expect(threadIds.size).toBeGreaterThanOrEqual(2);
  });

  it("fails the build when the transformer cannot load in a worker", async () => {
    const root = await makeImageApp({
      "unsafe-transformer.ts": `import { isMainThread } from "node:worker_threads";
if (!isMainThread) { throw new Error("main thread only"); }
${FAKE_TRANSFORMER}`,
      "images/a.png": "100x50",
      "images/b.png": "100x50",
      "images/c.png": "100x50",
    });
    const config = resolveConfig({
      images: { transformer: "unsafe-transformer.ts", widths: [50] },
    });
    const failure = await runGenerate(root, config).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("images.transformer");
    expect((failure as Error).message).toContain("main thread only");
    expect(existsSync(join(root, ".kamski", "internal", "images"))).toBe(false);
  });

  it("converts a single jpeg and a single webp image in process", async () => {
    const jpegRoot = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/photo.jpg": "400x200",
    });
    const jpeg = await runGenerate(
      jpegRoot,
      resolveConfig({ images: { transformer: "fake-transformer.ts", widths: [320] } }),
    );
    expect(jpeg.files).toContain("images/photo-320w.jpg");
    expect(jpeg.files).toContain("images/photo-320w.webp");
    const webpRoot = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/icon.webp": "64x64",
    });
    const webp = await runGenerate(
      webpRoot,
      resolveConfig({ images: { transformer: "fake-transformer.ts", widths: [320] } }),
    );
    expect(webp.files).toEqual(["images/icon.webp"]);
  });

  it("loads the declared transformer once per worker task path", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/hero.png": "100x50",
      "other-transformer.ts": FAKE_TRANSFORMER.replace(
        "export const transformer =",
        "export default",
      ),
    });
    const task = {
      file: "hero.png",
      format: "png" as const,
      formats: ["webp" as const],
      quality: 80,
      sourcePath: join(root, "images", "hero.png"),
      widths: [50],
    };
    const first = await runImageWorkerTask({
      ...task,
      stagingDir: join(root, "staging-a"),
      transformerPath: join(root, "fake-transformer.ts"),
    });
    const second = await runImageWorkerTask({
      ...task,
      stagingDir: join(root, "staging-b"),
      transformerPath: join(root, "fake-transformer.ts"),
    });
    const third = await runImageWorkerTask({
      ...task,
      stagingDir: join(root, "staging-c"),
      transformerPath: join(root, "other-transformer.ts"),
    });
    expect(first.files).toContain("images/hero-50w.webp");
    expect(second.files).toEqual(first.files);
    expect(third.files).toEqual(first.files);
    const variant = await readFile(join(root, "staging-c", "images", "hero-50w.webp"), "utf8");
    expect(variant).toBe("enc:webp:50x25:q80");
  });
});
