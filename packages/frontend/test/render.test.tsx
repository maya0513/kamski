import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import {
  createIslandCollector,
  defineIsland,
  islandNameFromFile,
  parseTrigger,
  triggerToString,
} from "../src/render/island.ts";
import { escapeAttr, escapeText, renderDocument, renderPage } from "../src/render/render.ts";

function Counter(props: { initial: number }) {
  return <button type="button">count {props.initial}</button>;
}

const CounterIsland = defineIsland(Counter, { trigger: "load" }),
  IdleIsland = defineIsland(Counter, { trigger: "idle" }),
  MediaIsland = defineIsland(Counter, { trigger: { media: "(min-width: 600px)" } }),
  StaticIsland = defineIsland(Counter, { trigger: "none" });

function Echo(props: { label: string; children?: unknown }) {
  return (
    <div>
      {props.label}:{props.children === undefined ? "no-children" : "has-children"}
    </div>
  );
}

const EchoIsland = defineIsland(Echo, { trigger: "load" });

const islandInfo = new Map<object, { name: string; src: string }>([
  [CounterIsland.definition, { name: "Counter", src: "/assets/islands/Counter.js" }],
  [IdleIsland.definition, { name: "Idle", src: "/assets/islands/Idle.js" }],
  [MediaIsland.definition, { name: "Media", src: "/assets/islands/Media.js" }],
  [EchoIsland.definition, { name: "Echo", src: "/assets/islands/Echo.js" }],
]);

describe("triggers", () => {
  it("converts both ways", () => {
    expect(triggerToString("load")).toBe("load");
    expect(triggerToString("none")).toBe("none");
    expect(triggerToString({ media: "(hover)" })).toBe("media:(hover)");
    expect(parseTrigger("visible")).toBe("visible");
    expect(parseTrigger("none")).toBe("none");
    expect(parseTrigger("media:(hover)")).toEqual({ media: "(hover)" });
    expect(() => parseTrigger("whenever")).toThrow("unknown hydrate trigger");
  });
});

describe("defineIsland", () => {
  it("exposes its definition (identity comes from the file, not a name)", () => {
    expect(CounterIsland.definition.component).toBe(Counter);
    expect(CounterIsland.definition.trigger).toBe("load");
  });

  it("defaults the trigger to load when options are omitted", () => {
    const DefaultIsland = defineIsland(Counter);
    expect(DefaultIsland.definition.trigger).toBe("load");
    const EmptyOptionsIsland = defineIsland(Counter, {});
    expect(EmptyOptionsIsland.definition.trigger).toBe("load");
  });
});

describe("islandNameFromFile", () => {
  it("derives the name from the file name", () => {
    expect(islandNameFromFile("Counter.tsx")).toBe("Counter");
    expect(islandNameFromFile("ui/Badge.ts")).toBe("Badge");
  });
  it("derives the name from windows-style paths", () => {
    expect(islandNameFromFile(String.raw`sub\Counter.tsx`)).toBe("Counter");
  });
  it("only strips an extension at the very end of the name", () => {
    expect(() => islandNameFromFile("a.tsxb")).toThrow("invalid island file name");
  });
  it("rejects names that are not valid identifiers-ish", () => {
    expect(() => islandNameFromFile("1bad.tsx")).toThrow("invalid island file name");
    expect(() => islandNameFromFile("bad name.tsx")).toThrow("invalid island file name");
  });
});

describe("renderPage", () => {
  it("renders static pages without islands", () => {
    const page = renderPage(<main>hello</main>);
    expect(page.bodyHtml).toBe("<main>hello</main>");
    expect(page.islands).toEqual([]);
  });
  it("wraps islands, renders their SSR html and collects serialized props", () => {
    const page = renderPage(
      <main>
        <CounterIsland initial={5} />
        <IdleIsland initial={1} />
        <MediaIsland initial={2} />
      </main>,
      { islandInfo },
    );
    expect(page.bodyHtml).toContain("<kamski-island");
    expect(page.bodyHtml).toContain('data-kamski-island="Counter"');
    expect(page.bodyHtml).toContain('data-kamski-src="/assets/islands/Counter.js"');
    expect(page.islands[0]?.src).toBe("/assets/islands/Counter.js");
    expect(page.bodyHtml).toContain("count 5");
    expect(page.islands.map((i) => i.name)).toEqual(["Counter", "Idle", "Media"]);
    expect(page.islands.map((i) => i.trigger)).toEqual([
      "load",
      "idle",
      "media:(min-width: 600px)",
    ]);
    expect(page.islands[0]?.id).toBe(0);
  });
  it("renders a none island on the server only, outside the payload", () => {
    const page = renderPage(
      <main>
        <StaticIsland initial={7} />
        <CounterIsland initial={1} />
      </main>,
      { islandInfo },
    );
    expect(page.bodyHtml).toContain('<button type="button">count 7</button>');
    expect(page.islands.map((i) => i.name)).toEqual(["Counter"]);
    const onlyStatic = renderPage(<StaticIsland initial={7} />);
    expect(onlyStatic.bodyHtml).toBe('<button type="button">count 7</button>');
    expect(onlyStatic.islands).toEqual([]);
    const html = renderDocument({ page: onlyStatic, title: "T" });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("kamski-island");
  });

  it("rejects islands that are not in the build's island map", () => {
    expect(() => renderPage(<CounterIsland initial={1} />)).toThrow("not registered");
  });
  it("renders an island directly when there is no collector (client path)", () => {
    const html = renderToString(<CounterIsland initial={9} />);
    expect(html).toBe('<button type="button">count 9</button>');
  });
  it("accepts an explicitly undefined children prop", () => {
    const props = { children: undefined, initial: 1 };
    const page = renderPage(h(CounterIsland, props), { islandInfo });
    expect(page.islands).toHaveLength(1);
  });
  it("renders island children as static content in a kamski-children element", () => {
    const page = renderPage(
      <main>
        <CounterIsland initial={3}>
          <span>slot text</span>
        </CounterIsland>
      </main>,
      { islandInfo },
    );
    expect(page.bodyHtml).toContain("<kamski-children><span>slot text</span></kamski-children>");
    expect(page.bodyHtml).toContain("count 3");
    expect(page.islands[0]?.props).not.toContain("slot");
  });
  it("does not render a kamski-children element when the island has no children", () => {
    const page = renderPage(<CounterIsland initial={1} />, { islandInfo });
    expect(page.bodyHtml).not.toContain("kamski-children");
  });
  it("does not pass children to the island component", () => {
    const page = renderPage(
      <EchoIsland label="x">
        <span>child</span>
      </EchoIsland>,
      { islandInfo },
    );
    expect(page.bodyHtml).toContain("x:no-children");
    expect(page.bodyHtml).toContain("<kamski-children><span>child</span></kamski-children>");
  });
  it("renders text children and islands nested inside children", () => {
    const page = renderPage(
      <CounterIsland initial={1}>
        text <IdleIsland initial={2} />
      </CounterIsland>,
      { islandInfo },
    );
    expect(page.islands.map((i) => i.name)).toEqual(["Counter", "Idle"]);
    expect(page.bodyHtml).toContain("<kamski-children>text <kamski-island");
    expect(page.bodyHtml).toContain('data-kamski-island="Idle"');
  });
});

describe("collector", () => {
  it("assigns sequential ids and resolves names", () => {
    const defs = new Map<object, { name: string; src: string }>([
      [CounterIsland.definition, { name: "Counter", src: "/assets/islands/Counter.js" }],
      [IdleIsland.definition, { name: "Idle", src: "/assets/islands/Idle.js" }],
    ]);
    const collector = createIslandCollector((definition) => defs.get(definition));
    expect(collector.register(CounterIsland.definition, {})).toEqual({
      id: 0,
      name: "Counter",
      props: '["obj",0,[]]',
      src: "/assets/islands/Counter.js",
      trigger: "load",
    });
    expect(collector.register(IdleIsland.definition, { x: 1 })).toEqual({
      id: 1,
      name: "Idle",
      props: '["obj",0,[["x",1]]]',
      src: "/assets/islands/Idle.js",
      trigger: "idle",
    });
    expect(collector.instances.map((i) => i.name)).toEqual(["Counter", "Idle"]);
    expect(() => collector.register(MediaIsland.definition, {})).toThrow("not registered");
  });
});

describe("renderDocument", () => {
  it("emits a full document without scripts when there are no islands", () => {
    const html = renderDocument({ page: renderPage(<p>x</p>), title: "T" });
    expect(html).toContain("<title>T</title>");
    expect(html).not.toContain("<script");
    expect(html.startsWith("<!doctype html>")).toBe(true);
  });
  it("emits payload and loader when there are islands", () => {
    const html = renderDocument({
      lang: "ja",
      loaderSrc: "/assets/client.js",
      page: renderPage(<CounterIsland initial={1} />, { islandInfo }),
      title: "T",
    });
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain("data-kamski-payload");
    expect(html).toContain('<script type="module" src="/assets/client.js"></script>');
  });
  it("emits the navigation script even without islands", () => {
    const html = renderDocument({
      navigationSrc: "/assets/client.js",
      page: renderPage(<p>x</p>),
      title: "T",
    });
    expect(html).toContain('<script type="module" src="/assets/client.js"></script>');
    expect(html).not.toContain("data-kamski-payload");
  });
  it("emits both scripts when a page has islands and navigation", () => {
    const html = renderDocument({
      loaderSrc: "/assets/client.js",
      navigationSrc: "/assets/client.js",
      page: renderPage(<CounterIsland initial={1} />, { islandInfo }),
      title: "T",
    });
    const scripts = html.match(/<script type="module"/gu) ?? [];
    expect(scripts).toHaveLength(2);
  });
  it("emits the exact document when there are no islands", () => {
    const html = renderDocument({ page: renderPage(<p>x</p>), title: "T" });
    expect(html).toBe(
      [
        "<!doctype html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>T</title>",
        "</head>",
        "<body>",
        "<p>x</p>",
        "</body>",
        "</html>",
        "",
      ].join("\n"),
    );
  });
  it("emits the exact document with islands, escaping the payload", () => {
    const entry = {
      id: 0,
      name: "Counter",
      props: '{"$":"str","v":"</p>"}',
      src: "/assets/islands/Counter.js",
      trigger: "load",
    };
    const html = renderDocument({
      loaderSrc: "/assets/client.js",
      page: { bodyHtml: "<p>x</p>", islands: [entry] },
      title: "T",
    });
    const payload = JSON.stringify([entry]).replaceAll("<", String.raw`\u003c`);
    expect(html).toBe(
      [
        "<!doctype html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>T</title>",
        "</head>",
        "<body>",
        "<p>x</p>",
        `<script type="application/json" data-kamski-payload>${payload}</script>`,
        '<script type="module" src="/assets/client.js"></script>',
        "</body>",
        "</html>",
        "",
      ].join("\n"),
    );
    expect(payload).toContain(String.raw`\u003c/p>`);
  });
  it("emits the exact document with meta tags", () => {
    const html = renderDocument({
      meta: { description: "desc", image: "/og.png" },
      page: renderPage(<p>x</p>),
      title: "T",
    });
    expect(html).toBe(
      [
        "<!doctype html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>T</title>",
        '<meta property="og:title" content="T">',
        '<meta property="og:type" content="website">',
        '<meta name="description" content="desc">',
        '<meta property="og:description" content="desc">',
        '<meta property="og:image" content="/og.png">',
        '<meta name="twitter:card" content="summary_large_image">',
        '<meta name="twitter:title" content="T">',
        '<meta name="twitter:description" content="desc">',
        '<meta name="twitter:image" content="/og.png">',
        "</head>",
        "<body>",
        "<p>x</p>",
        "</body>",
        "</html>",
        "",
      ].join("\n"),
    );
  });
  it("emits only og:title for an empty meta and escapes meta values", () => {
    const html = renderDocument({ meta: {}, page: renderPage(<p>x</p>), title: "T" });
    expect(html).toContain('<meta property="og:title" content="T">');
    expect(html).not.toContain("og:description");
    expect(html).not.toContain("og:image");
    const escaped = renderDocument({
      meta: { description: 'a "quoted" desc' },
      page: renderPage(<p>x</p>),
      title: "T",
    });
    expect(escaped).toContain('<meta name="description" content="a &quot;quoted&quot; desc">');
    expect(escaped).not.toContain("og:image");
  });
  it("emits canonical, robots, and structured data resolved against the site", () => {
    const html = renderDocument({
      meta: {
        canonical: "/posts/hello",
        image: "/og.png",
        imageAlt: "Cover",
        robots: "noindex",
        structuredData: { "@type": "Article", headline: "Hello </script>" },
        type: "article",
      },
      page: renderPage(<p>x</p>),
      site: "https://example.com",
      title: "T",
    });
    expect(html).toContain('<link rel="canonical" href="https://example.com/posts/hello">');
    expect(html).toContain('<meta property="og:url" content="https://example.com/posts/hello">');
    expect(html).toContain('<meta property="og:image" content="https://example.com/og.png">');
    expect(html).toContain('<meta property="og:image:alt" content="Cover">');
    expect(html).toContain('<meta property="og:type" content="article">');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain(
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hello \\u003c/script>"}</script>',
    );
  });
  it("requires loaderSrc when islands exist", () => {
    expect(() =>
      renderDocument({
        page: renderPage(<CounterIsland initial={1} />, { islandInfo }),
        title: "T",
      }),
    ).toThrow("loaderSrc is required");
  });
  it("escapes title and attributes", () => {
    const html = renderDocument({
      lang: 'en"x',
      page: renderPage(<p>x</p>),
      title: "<b>&",
    });
    expect(html).toContain("<title>&lt;b&gt;&amp;</title>");
    expect(html).toContain('<html lang="en&quot;x">');
    expect(escapeText("a<b>c&d")).toBe("a&lt;b&gt;c&amp;d");
    expect(escapeAttr('a"b')).toBe("a&quot;b");
  });
});
