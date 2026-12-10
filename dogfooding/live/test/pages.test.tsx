// @vitest-environment happy-dom
import { loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import CrashPage, { load as crashLoad } from "../routes/crash.tsx";
import BoardPage, {
  ConditionsSection,
  LegacySection,
  RosterSection,
  legacyErrorFallback,
  load as boardLoad,
} from "../routes/index.tsx";
import { cookieRequest, loadContext, makeApp, saveDisplayName } from "./helpers.ts";

describe("board page", () => {
  it("loads anonymous props and renders the shell with fallbacks", async () => {
    const ctx = createCtx();
    const props = loadProps(await boardLoad(loadContext({ ctx })));
    expect(props).toEqual({ displayName: "", openTasks: 14, zoneCount: 4 });
    const html = renderToString(<BoardPage {...props} />);
    expect(html).toContain("Live Board");
    expect(html).toContain("Set a display name");
    expect(html).toContain("Loading the crew roster");
    expect(html).toContain("Loading site conditions");
    expect(html).toContain("Loading the legacy feed");
    expect(html).toContain("Board updates, as they happen");
    expect(html).toContain("Notice of the day");
    expect(html).toContain("Pocket radio");
  });

  it("greets a visitor whose display name is in the session", async () => {
    const app = makeApp();
    const cookie = await saveDisplayName(app, "Rin");
    const props = loadProps(
      await boardLoad(loadContext({ ctx: app.ctx, request: cookieRequest("/", cookie) })),
    );
    expect(props.displayName).toBe("Rin");
    const html = renderToString(<BoardPage {...props} />);
    expect(html).toContain("Welcome back, Rin.");
  });

  it("resolves the streamed sections", async () => {
    const roster = renderToString(await RosterSection());
    expect(roster).toContain("Crew on site");
    const conditions = renderToString(await ConditionsSection());
    expect(conditions).toContain("Site conditions");
  });

  it("fails the legacy section and renders its error fallback", async () => {
    await expect(LegacySection()).rejects.toThrow("the legacy roster feed is offline");
    const fromError = renderToString(
      <>{legacyErrorFallback(new Error("the legacy roster feed is offline"))}</>,
    );
    expect(fromError).toContain("The legacy feed is unavailable");
    expect(fromError).toContain("the legacy roster feed is offline");
    const fromUnknown = renderToString(<>{legacyErrorFallback("nope")}</>);
    expect(fromUnknown).toContain("unknown error");
  });
});

describe("shell pages", () => {
  it("renders the layout around its children", () => {
    const html = renderToString(
      <Layout params={{}} slots={{}}>
        <main>
          <h1>Inside</h1>
        </main>
      </Layout>,
    );
    expect(html).toContain("Live Board");
    expect(html).toContain("Inside");
    expect(html).toContain("/style.css");
  });

  it("fails the crash drill load and renders its unreachable page", () => {
    expect(() => crashLoad()).toThrow("the crash drill page always fails");
    expect(renderToString(<CrashPage />)).toContain("Crash drill");
  });

  it("renders the 404 and 500 pages", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — off the board");
    expect(renderToString(<ErrorPage />)).toContain("500 — the board fell over");
  });
});
