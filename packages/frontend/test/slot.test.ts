import { Component, Fragment, h, type ComponentChildren, type VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import type { LayoutProps } from "../src/routing/manifest.ts";
import { renderPage } from "../src/render/render.ts";
import { Slot, composePage, layoutElement } from "../src/render/slot.ts";

class ClassPage extends Component<Record<string, unknown>> {
  public override render(): ComponentChildren {
    return h("p", null, "body");
  }
}

function text(node: ComponentChildren): string {
  return renderToString(h(Fragment, null, node));
}

function FragmentSlotsPage(): ComponentChildren {
  return h(
    Fragment,
    null,
    h(Slot, { name: "header" }, h("span", null, "head")),
    h("h1", null, "title"),
    h(Slot, null, h("em", null, "default part")),
  );
}

function SingleSlotPage(): ComponentChildren {
  return h(Slot, { name: "only" }, "content");
}

function UnnamedRootSlotPage(): ComponentChildren {
  return h(Slot, null, "content");
}

function RepeatedSlotsPage(): ComponentChildren {
  return h(Fragment, null, h(Slot, { name: "x" }, "one"), h(Slot, { name: "x" }, "two"));
}

function TextPage(): ComponentChildren {
  return "just text";
}

function SlottedPage(): ComponentChildren {
  return h(Fragment, null, h(Slot, { name: "header" }, "H"), h("p", null, "body"));
}

function Layout(props: LayoutProps): VNode {
  const author = typeof props.data?.author === "string" ? props.data.author : "";
  return h(
    "div",
    null,
    h("header", null, props.slots.header),
    h("main", null, props.children),
    h("footer", null, author),
  );
}

describe("Slot", () => {
  it("renders its children in place when it is not collected", () => {
    expect(renderToString(h(Slot, { name: "header" }, "inner"))).toBe("inner");
    expect(renderToString(h(Slot, null, "plain"))).toBe("plain");
  });
});

describe("composePage", () => {
  it("does not call the component directly when extraction is off", () => {
    let calls = 0;
    function Page(): VNode {
      calls += 1;
      return h("p", null, "body");
    }
    const { content, slots } = composePage(Page, {}, false);
    expect(calls).toBe(0);
    expect(content.type).toBe(Page);
    expect(slots).toEqual({});
  });

  it("does not collect slots from class components", () => {
    const { content, slots } = composePage(ClassPage, {}, true);
    expect(content.type).toBe(ClassPage);
    expect(slots).toEqual({});
  });

  it("collects named slots from the top level of a fragment", () => {
    const { content, slots } = composePage(FragmentSlotsPage, {}, true);
    expect(text(slots.header)).toBe("<span>head</span>");
    expect(text(content)).toBe("<h1>title</h1><em>default part</em>");
  });

  it("collects a page that returns a single named slot", () => {
    const { content, slots } = composePage(SingleSlotPage, {}, true);
    expect(text(content)).toBe("");
    expect(text(slots.only)).toBe("content");
  });

  it("keeps an unnamed root slot as the page content", () => {
    const { content, slots } = composePage(UnnamedRootSlotPage, {}, true);
    expect(text(content)).toBe("content");
    expect(slots).toEqual({});
  });

  it("leaves pages that return a plain element untouched", () => {
    const tree = h("div", null, h(Slot, { name: "deep" }, "nested"));
    function Page(): VNode {
      return tree;
    }
    const { content, slots } = composePage(Page, {}, true);
    expect(content).toBe(tree);
    expect(slots).toEqual({});
    expect(text(content)).toBe("<div>nested</div>");
  });

  it("concatenates repeated slots under one name, in order", () => {
    const { slots } = composePage(RepeatedSlotsPage, {}, true);
    expect(text(slots.x)).toBe("onetwo");
  });

  it("wraps non-VNode return values as content", () => {
    const { content, slots } = composePage(TextPage, {}, true);
    expect(text(content)).toBe("just text");
    expect(slots).toEqual({});
  });

  it("delivers slots and data to layouts, like the generated entry does", () => {
    const composed = composePage(SlottedPage, {}, true);
    const tree = layoutElement(
      Layout,
      { locale: "en", params: {}, pathname: "/", slots: composed.slots, data: { author: "maya" } },
      composed.content,
    );
    expect(renderPage(tree).bodyHtml).toBe(
      "<div><header>H</header><main><p>body</p></main><footer>maya</footer></div>",
    );
  });
});

describe("composePage non-vnode results", () => {
  it("wraps a null result instead of treating it as a vnode", () => {
    const composed = composePage(() => null, {}, true);
    expect(text(composed.content)).toBe("");
    expect(composed.slots).toEqual({});
  });
});
