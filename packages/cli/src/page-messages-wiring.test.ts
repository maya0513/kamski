import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { clientLoaderPlan } from "./build/client-assets.ts";
import { serverEntryWith } from "./server-entry.test-helpers.ts";

const pageMessages = {
  defaultLocale: "en",
  messages: { en: { loading: "Please wait" }, ja: { loading: "読み込み中" } },
};

describe("page messages wiring", () => {
  it("carries page messages into the client loader plan", () => {
    const plan = clientLoaderPlan({
      config: resolveConfig({ title: "App" }),
      declarations: { "/app": { render: "client" } },
      layouts: [],
      pageMessages,
      pages: [{ file: "app.tsx", pattern: "/app" }],
    });
    expect(plan.loader.pageMessages).toEqual(pageMessages);
    expect(plan.pageFiles).toEqual([{ file: "app.tsx", layoutFiles: [], pattern: "/app" }]);
  });

  it("carries page messages into the generated server shell", () => {
    const source = serverEntryWith({
      pageMessages,
      pages: [{ file: "app.tsx", pattern: "/app" }],
    });
    expect(source).toContain(
      'const pageMessages: PageMessages | undefined = {"defaultLocale":"en","messages":{"en":{"loading":"Please wait"},"ja":{"loading":"読み込み中"}}};',
    );
    expect(source).toContain('pageMessageText(pageMessages, locale, "loading")');
  });
});
