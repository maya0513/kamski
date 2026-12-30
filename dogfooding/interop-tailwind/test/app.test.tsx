// @vitest-environment happy-dom
import { loadContext, loadProps } from "@kamski-js/frontend/testing";
import { render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import config from "../kamski.config.ts";
import { tailwindPrepare } from "../lib/prepare.ts";
import { books, filterBooks } from "../server/data.ts";
import { createCtx } from "../kamski.server.ts";
import { FinishedToggle } from "../islands/FinishedToggle.tsx";
import Layout from "../routes/_layout.tsx";
import Home, { page as pageDeclaration42 } from "../routes/index.tsx";
const load = pageDeclaration42.load as NonNullable<typeof pageDeclaration42.load>;

describe("stylesheet declaration", () => {
  it("declares the externally generated stylesheet as a required asset", () => {
    expect(config.requiredAssets).toEqual(["style.css"]);
    expect(config.plugins?.map((plugin) => plugin.name)).toEqual(["tailwind"]);
  });

  it("declares its inputs and outputs and generates the stylesheet", async () => {
    const root = join(import.meta.dirname, "..");
    expect(tailwindPrepare.inputs).toEqual([
      "styles/**/*.css",
      "routes/**/*.tsx",
      "islands/**/*.tsx",
    ]);
    expect(tailwindPrepare.outputs).toEqual(["public/style.css"]);
    await tailwindPrepare.generate({ root });
    expect(await readFile(join(root, "public/style.css"), "utf8")).toContain(".bg-paper");
  }, 60_000);
});

describe("reading list page", () => {
  it("loads books and renders tailwind classes", () => {
    const props = loadProps(load(loadContext(createCtx())));
    expect(props.total).toBe(3);
    expect(props.finished).toBe(2);
    const html = renderToString(
      <Home {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("The Last Ferry");
    expect(html).toContain("max-w-2xl");
    expect(html).toContain("finished");
    expect(html).toContain("in progress");
  });

  it("renders the layout with the stylesheet link", () => {
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>child</p>
      </Layout>,
    );
    expect(html).toContain("/style.css");
    expect(html).toContain("bg-paper");
    expect(html).toContain("child");
  });

  it("filters books directly", () => {
    expect(filterBooks(books, {})).toHaveLength(3);
    expect(filterBooks(books, { finished: true, genre: "poetry" })).toHaveLength(1);
    expect(filterBooks(books, { finished: false, genre: "poetry" })).toHaveLength(0);
  });
});

describe("finished toggle island", () => {
  it("toggles the finished count", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(<FinishedToggle finished={2} total={3} />, container);
    const button = container.querySelector("button");
    if (button === null) {
      throw new Error("no button");
    }
    expect(container.textContent).not.toContain("2 of 3 finished");
    button.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(container.textContent).toContain("2 of 3 finished");
    button.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(container.textContent).not.toContain("2 of 3 finished");
    render(null, container);
    container.remove();
  });
});
