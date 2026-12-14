import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { staticHeadersSource, writeStaticHeadersFile } from "../src/build/headers-file.ts";

const frameworkOnly = [
  "# kamski build が生成する静的アセット用ヘッダー。手で編集しない。",
  "/*",
  "\tReferrer-Policy: same-origin",
  "\tX-Content-Type-Options: nosniff",
  "",
  "/*.html",
  "\tX-Frame-Options: SAMEORIGIN",
  "",
  "/*.svg",
  "\tContent-Security-Policy: sandbox",
  "",
  "/assets/*",
  "\tCache-Control: public, max-age=3600",
  "",
  "/assets/shared-*.js",
  "\tCache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

describe("staticHeadersSource", () => {
  it("emits the framework rules matching the Node static resolver", () => {
    expect(staticHeadersSource(null)).toBe(frameworkOnly);
    expect(staticHeadersSource("")).toBe(frameworkOnly);
    expect(staticHeadersSource("  \n")).toBe(frameworkOnly);
  });

  it("appends user rules after the framework rules", () => {
    const user = "/static/*\n\tX-Custom-Header: yes\n";
    expect(staticHeadersSource(user)).toBe(`${frameworkOnly}\n${user}`);
  });

  it("adds a trailing newline to user rules that lack one", () => {
    const user = "/static/*\n\tX-Custom-Header: yes";
    expect(staticHeadersSource(user)).toBe(`${frameworkOnly}\n${user}\n`);
  });

  it("drops framework headers the user declares, whatever the pattern or case", () => {
    const user = "/secure/*\n\tx-frame-options: DENY\n\tReferrer-Policy: no-referrer\n";
    const source = staticHeadersSource(user);
    expect(source).not.toContain("SAMEORIGIN");
    expect(source).not.toContain("same-origin");
    expect(source).toContain("\tX-Content-Type-Options: nosniff");
    expect(source).toContain("\tContent-Security-Policy: sandbox");
    expect(source.endsWith(user)).toBe(true);
  });

  it("drops the framework asset cache rules when the user declares Cache-Control", () => {
    const user = "/static/*\n\tCache-Control: public, max-age=31536000, immutable\n";
    const source = staticHeadersSource(user);
    expect(source).not.toContain("/assets/*");
    expect(source).not.toContain("/assets/shared-*.js");
    expect(source.endsWith(user)).toBe(true);
  });

  it("keeps framework rules when the user only detaches a header on some paths", () => {
    const user = "/embed/*\n\t! X-Frame-Options\n";
    const source = staticHeadersSource(user);
    expect(source).toContain("\tX-Frame-Options: SAMEORIGIN");
    expect(source.endsWith(user)).toBe(true);
  });

  it("emits only the user rules when the user declares every framework header", () => {
    const user = [
      "/*",
      "\tReferrer-Policy: no-referrer",
      "\tX-Content-Type-Options: nosniff",
      "\tX-Frame-Options: DENY",
      "\tContent-Security-Policy: sandbox",
      "\tCache-Control: no-store",
      "",
    ].join("\n");
    expect(staticHeadersSource(user)).toBe(user);
  });

  it("recognizes user headers in CRLF files", () => {
    const user = "/*\r\n\tX-Frame-Options: DENY\r\n";
    expect(staticHeadersSource(user)).not.toContain("SAMEORIGIN");
  });
});

describe("writeStaticHeadersFile", () => {
  it("writes the framework file into outDir and records it", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-headers-")),
      written: string[] = [];
    await writeStaticHeadersFile({
      outDir: join(root, "dist"),
      root,
      userSource: null,
      written,
    });
    expect(await readFile(join(root, "dist", "_headers"), "utf8")).toBe(frameworkOnly);
    expect(written).toEqual([join("dist", "_headers")]);
  });

  it("merges a user public/_headers and records the merged file once", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-headers-")),
      written: string[] = [],
      user = "/static/*\n\tX-Custom-Header: yes\n";
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "_headers"), user);
    await writeStaticHeadersFile({
      outDir: join(root, "dist"),
      root,
      userSource: user,
      written,
    });
    expect(await readFile(join(root, "dist", "_headers"), "utf8")).toBe(
      `${frameworkOnly}\n${user}`,
    );
    expect(written).toEqual([join("dist", "_headers")]);
  });
});
