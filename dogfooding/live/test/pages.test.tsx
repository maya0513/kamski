// @vitest-environment happy-dom
import { loadContext, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import ChannelsPage from "../routes/channels.tsx";
import CrashPage, { page as pageDeclaration32 } from "../routes/crash.tsx";
const crashLoad = pageDeclaration32.load as NonNullable<typeof pageDeclaration32.load>;
import BoardPage, {
  ConditionsSection,
  CookSection,
  LegacySection,
  RecoverySection,
  RosterSection,
  SpotterSection,
  cookErrorFallback,
  legacyErrorFallback,
  page as pageDeclaration33,
} from "../routes/index.tsx";
const boardLoad = pageDeclaration33.load as NonNullable<typeof pageDeclaration33.load>;
import { cookieRequest, makeApp, saveDisplayName } from "./test-helpers.ts";

describe("board page", () => {
  it("loads anonymous props and renders the shell with fallbacks", async () => {
    const ctx = createCtx();
    const props = loadProps(await boardLoad(loadContext(ctx)));
    expect(props).toEqual({ displayName: "", openTasks: 14, zoneCount: 4 });
    const html = renderToString(<BoardPage {...props} />);
    expect(html).toContain("Live Board");
    expect(html).toContain("Set a display name");
    expect(html).toContain("Loading the crew roster");
    expect(html).toContain("Loading site conditions");
    expect(html).toContain("Loading the legacy feed");
    expect(html).toContain("Board updates, as they happen");
    expect(html).toContain("Notice of the day");
    expect(html).toContain("The printed roster hangs by the gatehouse door.");
    expect(html).toContain("Site channels");
    expect(html).toContain("Download the board snapshot");
  });

  it("greets a visitor whose display name is in the session", async () => {
    const app = makeApp();
    const cookie = await saveDisplayName(app, "Rin");
    const props = loadProps(
      await boardLoad(loadContext(app.ctx, { request: cookieRequest("/", cookie) })),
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
    expect(conditions).toContain("Pocket radio");
    const spotters = renderToString(await SpotterSection());
    expect(spotters).toContain("Three spotters are posted");
    const recovery = renderToString(await RecoverySection());
    expect(recovery).toContain("paper roster in the gatehouse");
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
    expect(fromUnknown).toContain("Loading the backup roster");
    await expect(CookSection()).rejects.toThrow("the kitchen roster is missing");
    const cook = renderToString(
      <>{cookErrorFallback(new Error("the kitchen roster is missing"))}</>,
    );
    expect(cook).toContain("Lunch is still at noon");
    const cookUnknown = renderToString(<>{cookErrorFallback("nope")}</>);
    expect(cookUnknown).toContain("unknown error");
  });
});

describe("shell pages", () => {
  it("renders the layout around its children", () => {
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <main>
          <h1>Inside</h1>
        </main>
      </Layout>,
    );
    expect(html).toContain("Live Board");
    expect(html).toContain("Inside");
    expect(html).toContain("/style.css");
    expect(html).toContain("/channels");
  });

  it("fails the crash drill load and renders its unreachable page", () => {
    expect(() => crashLoad()).toThrow("the crash drill page always fails");
    expect(renderToString(<CrashPage />)).toContain("Crash drill");
  });

  it("renders the channels page with the shift summary", () => {
    const html = renderToString(<ChannelsPage />);
    expect(html).toContain("Site channels");
    expect(html).toContain("Listening to the gate channel");
    expect(html).toContain("Shift summary");
    expect(html).toContain("9007199254740993");
    expect(html).toContain("2026-12-13T06:00:00.000Z");
    expect(html).toContain("gate, safety, weather");
    expect(html).toContain("North gate: 3 open tasks");
  });

  it("renders the 404 and 500 pages", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — off the board");
    expect(renderToString(<ErrorPage />)).toContain("500 — the board fell over");
  });
});
