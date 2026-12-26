// @vitest-environment happy-dom
import { createTestClient } from "@kamski-js/backend/testing";
import { render } from "preact";
import { renderToString } from "preact-render-to-string";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import health from "../endpoints/health.ts";
import { Counter } from "../islands/Counter.tsx";
import { StylexToggle } from "../islands/StylexToggle.tsx";
import { VanillaToggle } from "../islands/VanillaToggle.tsx";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";
import { pandaPrepare } from "../lib/prepare.ts";
import { stylexPlugin, vanillaExtract } from "../lib/vite-plugins.ts";
import Layout from "../routes/_layout.tsx";
import Home from "../routes/index.tsx";
import Panda from "../routes/panda.tsx";
import Stylex from "../routes/stylex.tsx";
import Vanilla from "../routes/vanilla.tsx";

describe("style gallery declaration", () => {
  it("declares the vite plugins and the externally generated panda stylesheet", () => {
    expect(config.requiredAssets).toEqual(["panda.css"]);
    expect(config.csp).toEqual({ directives: { "style-src": ["'self'"] } });
    expect(config.plugins?.map((plugin) => plugin.name)).toEqual([
      "panda",
      "vanilla-extract",
      "stylex",
    ]);
    expect(vanillaExtract().map((plugin) => plugin.name)).toContain("vite-plugin-vanilla-extract");
    expect(stylexPlugin().name).toContain("stylex");
  });
});

describe("panda prepare plugin", () => {
  it("declares its inputs and outputs and generates the stylesheet", async () => {
    const root = join(import.meta.dirname, "..");
    expect(pandaPrepare.inputs).toEqual([
      "panda.config.ts",
      "routes/**/*.tsx",
      "islands/**/*.tsx",
    ]);
    expect(pandaPrepare.outputs).toEqual(["public/panda.css", "styled-system/css/css.js"]);
    await pandaPrepare.generate({ root });
    expect(await readFile(join(root, "public/panda.css"), "utf8")).toContain("101, 112, 123");
  }, 60_000);
});

describe("style gallery pages", () => {
  it("renders each approach with its classes", () => {
    expect(renderToString(<Home />)).toContain("CSS Modules and native CSS");
    expect(renderToString(<Vanilla />)).toContain("vanilla-extract");
    expect(renderToString(<Panda />)).toContain("Panda CSS");
    const stylexHtml = renderToString(<Stylex />);
    expect(stylexHtml).toContain("StyleX");
    expect(stylexHtml).toContain("class=");
  });

  it("renders the layout with navigation and the panda stylesheet link", () => {
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>child</p>
      </Layout>,
    );
    expect(html).toContain("/panda.css");
    expect(html).toContain("gallery-shell");
    expect(html).toContain("child");
  });

  it("answers the health endpoint", async () => {
    const client = createTestClient([health], { ctx: createCtx() }),
      response = await client.request("GET", "/api/health");
    expect(await response.json()).toEqual({ approaches: 4, status: "ok" });
  });
});

describe("style gallery islands", () => {
  it("counts with the css module island", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(<Counter />, container);
    container.querySelector("button")?.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(container.textContent).toContain("Count 1");
    render(null, container);
    container.remove();
  });

  it("toggles notes in the vanilla-extract and stylex islands", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(
      <>
        <VanillaToggle />
        <StylexToggle />
      </>,
      container,
    );
    const buttons = container.querySelectorAll("button");
    buttons[0]?.click();
    buttons[1]?.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(container.textContent).toContain("vanilla note");
    expect(container.textContent).toContain("stylex note");
    buttons[0]?.click();
    buttons[1]?.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(container.textContent).not.toContain("vanilla note");
    expect(container.textContent).not.toContain("stylex note");
    render(null, container);
    container.remove();
  });
});
