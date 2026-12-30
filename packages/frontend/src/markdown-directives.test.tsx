import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  assertDirectiveRegistry,
  defineDirectives,
  type DirectiveRegistry,
} from "./render/directives.ts";
import { clearMarkdownRenderCache, markdownRoute, renderMarkdown } from "./render/markdown.ts";

const openFlag = v.coerce.boolean();
const labelWithDefault = v.default(v.string(), "section");

function registry(): DirectiveRegistry {
  return defineDirectives({
    callout: {
      component: (props: {
        childrenHtml: string;
        count: number;
        kind: string;
        open?: boolean | undefined;
        title: string;
      }) => (
        <aside data-kind={props.kind} data-open={String(props.open)}>
          <h2>{props.title}</h2>
          <p>{props.count} notes</p>
          <div dangerouslySetInnerHTML={{ __html: props.childrenHtml }} />
        </aside>
      ),
      escape: "text",
      props: v.object({
        count: v.coerce.number({ int: true, min: 0 }),
        kind: v.string(),
        open: v.optional(openFlag),
        title: v.string(),
      }),
    },
    divider: {
      component: (props: { childrenHtml: string; label: string }) => (
        <p>
          {props.label}
          {props.childrenHtml}
        </p>
      ),
      escape: "text",
      props: v.object({ label: labelWithDefault }),
    },
  });
}

describe("static markdown directives", () => {
  it("renders a declared component with coerced props and markdown children", () => {
    const html = renderMarkdown(
      [
        "# Before",
        "",
        ':::callout{kind="note" count=3 open title="A <title> & more"}',
        "Child **markdown** with a [link](/guide).",
        "",
        '::divider{label="inner"}',
        ":::",
        "",
        "After.",
      ].join("\n"),
      { directives: registry(), source: "guide.md" },
    );
    expect(html).toContain("<h1>Before</h1>");
    expect(html).toContain('data-kind="note"');
    expect(html).toContain('data-open="true"');
    expect(html).toContain("<h2>A &lt;title> &amp; more</h2>");
    expect(html).toContain("<p>3 notes</p>");
    expect(html).toContain("<strong>markdown</strong>");
    expect(html).toContain("<p>inner</p>");
    expect(html).toContain("<p>After.</p>");
    expect(html).not.toContain(":::callout");
  });

  it("renders leaf directives, defaults, quoted props, and nested containers", () => {
    const html = renderMarkdown(
      [
        "::divider",
        "",
        "::::callout{kind='outer' count=\"1\" title='It''s here'}",
        ':::callout{kind="inner" count=2 title="Inner"}',
        "deep",
        ":::",
        "::::",
      ].join("\n"),
      { directives: registry() },
    );
    expect(html).toContain("<p>section</p>");
    expect(html).toContain("It's here");
    expect(html).toContain('data-kind="inner"');
    expect(html).toContain("deep");
  });

  it("leaves directive-shaped lines inside code fences as code", () => {
    const html = renderMarkdown(
      ["```", ":::callout", "```", "", "~~~", "::divider", "~~~"].join("\n"),
      {
        directives: registry(),
      },
    );
    expect(html).toContain(":::callout");
    expect(html).toContain("::divider");
    expect(html).not.toContain("<aside");
  });

  it("rejects unknown, island, unclosed, and unmatched directives", () => {
    expect(() => renderMarkdown(":::missing\nbody\n:::\n", { directives: registry() })).toThrow(
      'unknown directive "missing" (declared directives: callout, divider)',
    );
    expect(() => renderMarkdown(":::missing\nbody\n:::\n")).toThrow(
      'unknown directive "missing" (declared directives: none)',
    );
    expect(() => renderMarkdown('::island{name="Counter"}\n', { directives: registry() })).toThrow(
      '"island" is not a directive',
    );
    expect(() =>
      renderMarkdown(':::callout{kind="note" count=1 title="T"}\nbody\n', {
        directives: registry(),
        source: "post.md",
      }),
    ).toThrow('(post.md line 1): directive "callout" is not closed');
    expect(() => renderMarkdown(":::\n", { directives: registry() })).toThrow(
      "closing ::: has no matching directive opening",
    );
    expect(() =>
      renderMarkdown('::::callout{kind="note" count=1 title="T"}\nbody\n:::\n', {
        directives: registry(),
      }),
    ).toThrow("closing ::: has no matching directive opening");
  });

  it("rejects unknown, missing, duplicate, and invalid props", () => {
    const directives = registry();
    expect(() =>
      renderMarkdown(':::callout{kind="note" count=1 title="T" extra="x"}\nbody\n:::\n', {
        directives,
      }),
    ).toThrow('directive "callout" has no prop "extra"');
    expect(() =>
      renderMarkdown(':::callout{kind="note" title="T"}\nbody\n:::\n', { directives }),
    ).toThrow("props do not match the declaration");
    expect(() =>
      renderMarkdown(':::callout{kind="note" count="many" title="T"}\nbody\n:::\n', {
        directives,
      }),
    ).toThrow("count must be a number");
    expect(() => renderMarkdown('::divider{label="a" label="b"}\n', { directives })).toThrow(
      'declares prop "label" twice',
    );
    expect(() => renderMarkdown("::divider{label=}\n", { directives })).toThrow(
      "props are malformed",
    );
    expect(() => renderMarkdown('::divider{label="a\\q"}\n', { directives })).toThrow(
      "has an invalid escape",
    );
    const bare = defineDirectives({
      bare: { component: () => <p>bare</p>, escape: "text", props: v.object({}) },
    });
    expect(() => renderMarkdown('::bare{extra="x"}\n', { directives: bare })).toThrow(
      "declared props are none",
    );
  });

  it("keys the render cache by the registry version", () => {
    clearMarkdownRenderCache();
    const body = '::divider{label="same"}\n';
    const first = defineDirectives({
      divider: {
        component: (props: { label: string }) => <p>first {props.label}</p>,
        escape: "text",
        props: v.object({ label: v.string() }),
      },
    });
    const second = defineDirectives({
      divider: {
        component: (props: { label: string }) => <p>second {props.label}</p>,
        escape: "text",
        props: v.object({ label: v.string() }),
      },
    });
    expect(renderMarkdown(body, { directives: first })).toContain("first same");
    expect(renderMarkdown(body, { directives: second })).toContain("second same");
    expect(renderMarkdown(body, { directives: first })).toContain("first same");
  });

  it("renders directives in markdown pages", () => {
    const mod = markdownRoute(
      '---\ntrust: author\n---\n::divider{label="page"}\n',
      "about.md",
      registry(),
    );
    expect(mod.default).toBeTypeOf("function");
    expect(() => markdownRoute("---\ntrust: author\n---\n::missing\n", "about.md")).toThrow(
      'unknown directive "missing"',
    );
  });
});

describe("defineDirectives declaration", () => {
  const entry = {
    component: () => <p>x</p>,
    escape: "text" as const,
    props: v.object({}),
  };

  it("rejects malformed registries and entries", () => {
    expect(() => defineDirectives(null as never)).toThrow("expects an object");
    expect(() => defineDirectives({ "Bad Name": entry })).toThrow("must be lowercase");
    expect(() => defineDirectives({ island: entry })).toThrow('"island" is not available');
    expect(() => defineDirectives({ note: null as never })).toThrow("must declare { component");
    expect(() => defineDirectives({ note: { ...entry, extra: true } as never })).toThrow(
      'unknown field "extra"',
    );
    expect(() => defineDirectives({ note: { ...entry, component: "x" } as never })).toThrow(
      "component function",
    );
    expect(() => defineDirectives({ note: { ...entry, escape: "raw" } as never })).toThrow(
      'escape: "text"',
    );
    expect(() => defineDirectives({ note: { ...entry, props: undefined } as never })).toThrow(
      "props schema",
    );
    expect(() => defineDirectives({ note: { ...entry, props: v.string() } as never })).toThrow(
      "v.object schema",
    );
    expect(() =>
      defineDirectives({ note: { ...entry, props: v.object({ childrenHtml: v.string() }) } }),
    ).toThrow('must not declare "childrenHtml"');
  });

  it("asserts a registry came from defineDirectives", () => {
    const directives = registry();
    expect(assertDirectiveRegistry(directives, "kamski.markdown.ts")).toBe(directives);
    expect(() => assertDirectiveRegistry({}, "kamski.markdown.ts")).toThrow(
      "kamski.markdown.ts must default-export defineDirectives({ ... })",
    );
    expect(() => assertDirectiveRegistry(null, "kamski.markdown.ts")).toThrow(
      "must default-export defineDirectives",
    );
  });
});
