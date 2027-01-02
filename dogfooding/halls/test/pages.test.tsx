// @vitest-environment happy-dom
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageContext } from "@kamski-js/frontend";
import { imageManifest } from "#kamski/images";
import enMessages from "../messages/en.ts";
import jaMessages from "../messages/ja.ts";
import { halls } from "../server/data.ts";
import { makeCtx } from "./test-helpers.ts";
import NotFound, { page as notFoundPage } from "../routes/_404.tsx";
import ErrorPage, { page as errorPage } from "../routes/_500.tsx";
import AppLayout, { layout as appLayout } from "../routes/app/_layout.tsx";
import BookingDetail, { page as bookingPage } from "../routes/app/bookings/[id].tsx";
import Bookings, { page as bookingsPage } from "../routes/app/bookings/index.tsx";
import HallDetail, { page as hallPage } from "../routes/app/halls/[id].tsx";
import Halls, { page as hallsPage } from "../routes/app/halls/index.tsx";
import GuidePage, { page as guidePage } from "../routes/guide/[slug].tsx";
import GuideIndex, { page as guideIndexPage } from "../routes/guide/index.tsx";
import Home, { page as homePage } from "../routes/index.tsx";
import Login, { page as loginPage } from "../routes/login.tsx";
import Status, { page as statusPage } from "../routes/status.tsx";
import SiteLayout from "../routes/_layout.tsx";
import { clearCookies, flush, installFetch, mount, setValue, submitForm } from "./dom-helpers.ts";

function mountPage(node: unknown) {
  return mount(h(ImageContext.Provider, { value: imageManifest }, node as never) as never);
}
import { apiClient } from "../lib/api.ts";
import { makeApp } from "./test-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  clearCookies();
  document.body.innerHTML = "";
});

function clientContext<Params extends Record<string, string> = Record<string, string>>(
  params: Params = {} as Params,
  pathname = "/app/halls",
  searchParams: Record<string, string> = {},
) {
  return {
    locale: "en" as const,
    params,
    pathname,
    searchParams,
    signal: new AbortController().signal,
  };
}

describe("static and server pages", () => {
  it("renders the home page in both locales", async () => {
    const en = await homePage.load?.({ locale: "en" } as never);
    expect(renderToString(h(Home, en as never))).toContain("Willow Hall");
    const ja = await homePage.load?.({ locale: "ja" } as never);
    expect(renderToString(h(Home, ja as never))).toContain("近所のホール");
  });

  it("renders the guide index and a guide from the content collection", async () => {
    const index = await guideIndexPage.load?.({ locale: "en" } as never);
    expect(renderToString(h(GuideIndex, index as never))).toContain("Booking rules");
    const paths = await guidePage.getStaticPaths?.({ locale: "ja" } as never);
    expect(paths).toContainEqual({ params: { slug: "booking-rules" } });
    const guide = await guidePage.load?.({
      locale: "en",
      params: { slug: "booking-rules" },
    } as never);
    const guideHtml = renderToString(h(GuidePage, guide as never));
    expect(guideHtml).toContain("first confirmed booking");
    expect(guideHtml).toContain('class="guide-note guide-note-warning"');
    expect(guideHtml).toContain("<strong>Cancelling</strong>");
    expect(guideHtml).not.toContain(":::note");
    const missing = await guidePage.load?.({ locale: "en", params: {} } as never);
    expect(missing).toMatchObject({ kamskiLoadResult: "notfound" });
  });

  it("renders the status page from ctx", async () => {
    const props = await statusPage.load?.({ ctx: makeCtx(), locale: "en" } as never);
    const html = renderToString(h(Status, props as never));
    expect(html).toContain("Confirmed bookings");
    expect(html).toContain("2");
  });

  it("renders error pages and layouts", async () => {
    const notFound = await notFoundPage.load?.({ locale: "en" } as never);
    expect(renderToString(h(NotFound, notFound as never))).toContain("404 — no such hall");
    const error = await errorPage.load?.({ locale: "ja" } as never);
    expect(renderToString(h(ErrorPage, error as never))).toContain("500");
    const layout = renderToString(
      h(SiteLayout, { locale: "en", pathname: "/guide", slots: {} } as never, h("p", null, "body")),
    );
    expect(layout).toContain("Community Halls");
    expect(layout).toContain("日本語");
    const appLayout = renderToString(
      h(
        AppLayout,
        { locale: "ja", pathname: "/ja/app/halls", slots: {} } as never,
        h("p", null, "body"),
      ),
    );
    expect(appLayout).toContain("ホール一覧");
  });
});

describe("page titles", () => {
  it("answers titles from props and locale", () => {
    const titleOf = (page: { title?: unknown }, props: object): unknown =>
      (page.title as (input: object) => string)(props);
    expect(titleOf(notFoundPage, { locale: "en" })).toBe("404 — no such hall");
    expect(titleOf(errorPage, { locale: "en" })).toContain("500");
    expect(titleOf(statusPage, { locale: "ja" })).toBe("状況");
    expect(titleOf(loginPage, { locale: "en" })).toBe("Sign in");
    expect(titleOf(hallsPage, { locale: "en" })).toBe("Halls");
    expect(titleOf(hallPage, { hall: { name: "Willow Hall" } })).toBe("Willow Hall");
    expect(titleOf(bookingsPage, { locale: "en" })).toBe("My bookings");
    expect(titleOf(bookingPage, { booking: { purpose: "Meeting" } })).toBe("Meeting");
    expect(titleOf(guideIndexPage, { locale: "en" })).toBe("Guide");
    expect(titleOf(guidePage, { title: "Booking rules" })).toBe("Booking rules");
  });
});

describe("client page loads", () => {
  it("loads halls and one hall through the generated client", async () => {
    const app = makeApp();
    installFetch(app);
    const list = await hallsPage.load?.(clientContext());
    expect(list).toMatchObject({ halls: [{ id: "willow" }, { id: "cedar" }, { id: "maple" }] });
    expect(
      renderToString(
        h(Halls, {
          ...(list as object),
          locale: "en",
          params: {},
          pathname: "/app/halls",
        } as never),
      ),
    ).toContain("Maple Hall");
    const one = await hallPage.load?.(clientContext({ id: "cedar" }));
    expect(one).toMatchObject({ hall: { name: "Cedar Room" } });
    const missing = await hallPage.load?.(clientContext({ id: "teapot" }));
    expect(missing).toMatchObject({ kamskiLoadResult: "notfound" });
  });

  it("redirects to login when bookings load without a session", async () => {
    const app = makeApp();
    installFetch(app);
    const result = await bookingsPage.load?.(clientContext({}, "/app/bookings"));
    expect(result).toMatchObject({
      kamskiLoadResult: "redirect",
      url: "/login?next=%2Fapp%2Fbookings",
    });
    const detail = await bookingPage.load?.(
      clientContext({ id: "booking-1" }, "/app/bookings/booking-1"),
    );
    expect(detail).toMatchObject({
      kamskiLoadResult: "redirect",
      url: "/login?next=%2Fapp%2Fbookings%2Fbooking-1",
    });
    const plain = await bookingPage.load?.(
      clientContext({ id: "booking-1" }, "/app/bookings/booking-1"),
    );
    expect(plain).toMatchObject({
      kamskiLoadResult: "redirect",
      url: "/login?next=%2Fapp%2Fbookings%2Fbooking-1",
    });
  });

  it("loads bookings and one booking for the signed-in user", async () => {
    const app = makeApp();
    installFetch(app);
    await apiClient().request("POST /api/login", {
      body: { email: "mina@halls.example", password: "willow-branch" },
    });
    const list = await bookingsPage.load?.(clientContext());
    expect(list).toMatchObject({ bookings: [{ id: "booking-1" }] });
    const one = await bookingPage.load?.(clientContext({ id: "booking-1" }));
    expect(one).toMatchObject({ booking: { purpose: "Neighborhood meeting" } });
    const other = await bookingPage.load?.(clientContext({ id: "booking-2" }));
    expect(other).toMatchObject({ kamskiLoadResult: "notfound" });
  });

  it("rethrows unexpected load failures", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    await expect(bookingsPage.load?.(clientContext())).rejects.toThrow("offline");
    await expect(bookingPage.load?.(clientContext({ id: "booking-1" }))).rejects.toThrow("offline");
    await expect(hallPage.load?.(clientContext({ id: "willow" }))).rejects.toThrow("offline");
  });

  it("loads the login page locale and a safe return path", async () => {
    expect(await loginPage.load?.(clientContext())).toEqual({
      locale: "en",
      next: "/app/halls",
    });
    expect(
      await loginPage.load?.(clientContext({}, "/login", { next: "/app/bookings/booking-1" })),
    ).toEqual({ locale: "en", next: "/app/bookings/booking-1" });
    expect(
      await loginPage.load?.(clientContext({}, "/login", { next: "https://evil.example" })),
    ).toEqual({ locale: "en", next: "/app/halls" });
  });

  it("carries the page state texts in the dictionaries", () => {
    expect(enMessages["page.loading"]).toBe("Loading…");
    expect(enMessages["page.retry"]).toBe("Retry");
    expect(jaMessages["page.notFound"]).toBe("404 — そのホールはありません");
    expect(statusPage.sitemap).toBe(true);
    expect(statusPage.navigation).toBe("document");
    const stateProps = { locale: "en", params: {}, pathname: "/app/halls" };
    expect(renderToString(h(appLayout.loading as never, stateProps as never))).toContain(
      "Loading…",
    );
    expect(
      renderToString(
        h(
          appLayout.error as never,
          { ...stateProps, error: new Error("x"), retry: () => undefined } as never,
        ),
      ),
    ).toContain("Retry");
    expect(renderToString(h(appLayout.notFound as never, stateProps as never))).toContain(
      "404 — no such hall",
    );
    expect(hallsPage.sitemap).toBe(true);
    expect(hallPage.sitemap).toEqual(["/app/halls/willow", "/app/halls/cedar", "/app/halls/maple"]);
  });
});

describe("client page forms", () => {
  it("signs in through the login form and reports bad credentials", async () => {
    const app = makeApp();
    installFetch(app);
    const navigateEvents: string[] = [];
    const listener = (event: Event): void => {
      navigateEvents.push((event as CustomEvent<{ url: string }>).detail.url);
    };
    globalThis.addEventListener("kamski:navigate", listener);
    try {
      const { container, unmount } = mountPage(
        h(Login, {
          locale: "en",
          next: "/app/bookings/booking-1",
          params: {},
          pathname: "/login",
        } as never),
      );
      const inputs = container.querySelectorAll("input");
      setValue(inputs[0] as HTMLInputElement, "mina@halls.example");
      setValue(inputs[1] as HTMLInputElement, "wrong");
      await flush();
      submitForm(container);
      await flush();
      await flush();
      expect(container.textContent).toContain("Sign in failed");
      setValue(inputs[1] as HTMLInputElement, "willow-branch");
      await flush();
      submitForm(container);
      await flush();
      await flush();
      expect(container.textContent).toContain("Signed in as Mina");
      expect(navigateEvents).toEqual(["/app/bookings/booking-1"]);
      unmount();
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });

  it("reports a network failure on the login form", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    const { container, unmount } = mountPage(
      h(Login, {
        locale: "en",
        next: "/app/bookings/booking-1",
        params: {},
        pathname: "/login",
      } as never),
    );
    const inputs = container.querySelectorAll("input");
    setValue(inputs[0] as HTMLInputElement, "mina@halls.example");
    setValue(inputs[1] as HTMLInputElement, "willow-branch");
    await flush();
    submitForm(container);
    await flush();
    await flush();
    expect(container.textContent).toContain("could not be loaded");
    unmount();
  });

  it("books a hall, reports a taken slot, and navigates to the booking", async () => {
    const app = makeApp();
    installFetch(app);
    await apiClient().request("POST /api/login", {
      body: { email: "mina@halls.example", password: "willow-branch" },
    });
    const navigateEvents: string[] = [];
    const listener = (event: Event): void => {
      navigateEvents.push((event as CustomEvent<{ url: string }>).detail.url);
    };
    globalThis.addEventListener("kamski:navigate", listener);
    try {
      const hall = halls[0] as (typeof halls)[number];
      const { container, unmount } = mountPage(
        h(HallDetail, {
          hall,
          locale: "en",
          params: { id: "willow" },
          pathname: "/app/halls/willow",
        } as never),
      );
      const purpose = container.querySelectorAll("input")[1] as HTMLInputElement;
      setValue(purpose, "Duplicate meeting");
      await flush();
      submitForm(container);
      await flush();
      expect(container.textContent).toContain("already booked");
      const date = container.querySelectorAll("input")[0] as HTMLInputElement;
      setValue(date, "2027-03-01");
      setValue(purpose, "Spring meeting");
      const slot = container.querySelector("select") as HTMLSelectElement;
      setValue(slot, "evening");
      await flush();
      submitForm(container);
      await flush();
      expect(navigateEvents).toEqual(["/app/bookings/booking-3"]);
      unmount();
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });

  it("reports unknown-hall and network failures on the booking form", async () => {
    const app = makeApp();
    installFetch(app);
    await apiClient().request("POST /api/login", {
      body: { email: "mina@halls.example", password: "willow-branch" },
    });
    const ghost = { capacity: 1, equipment: [], id: "teapot", name: "Teapot" };
    const first = mountPage(
      h(HallDetail, {
        hall: ghost,
        locale: "en",
        params: { id: "teapot" },
        pathname: "/x",
      } as never),
    );
    setValue(first.container.querySelectorAll("input")[1] as HTMLInputElement, "Tea party");
    await flush();
    submitForm(first.container);
    await flush();
    expect(first.container.textContent).toContain("not on the booking desk");
    first.unmount();
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    const second = mountPage(
      h(HallDetail, {
        hall: ghost,
        locale: "en",
        params: { id: "teapot" },
        pathname: "/x",
      } as never),
    );
    setValue(second.container.querySelectorAll("input")[1] as HTMLInputElement, "Tea party");
    await flush();
    submitForm(second.container);
    await flush();
    await flush();
    expect(second.container.textContent).toContain("could not be loaded");
    second.unmount();
  });

  it("lists bookings, signs out, and reports a sign-out failure", async () => {
    const app = makeApp();
    installFetch(app);
    await apiClient().request("POST /api/login", {
      body: { email: "mina@halls.example", password: "willow-branch" },
    });
    const bookings = app.ctx.bookings.filter((booking) => booking.userId === "mina");
    const { container, unmount } = mountPage(
      h(Bookings, { bookings, locale: "en", params: {}, pathname: "/app/bookings" } as never),
    );
    expect(container.textContent).toContain("Neighborhood meeting");
    const signOutButton = container.querySelector("button");
    signOutButton?.click();
    signOutButton?.click();
    await flush();
    const after = await bookingsPage.load?.(clientContext());
    expect(after).toMatchObject({ kamskiLoadResult: "redirect" });
    unmount();
    const empty = mountPage(
      h(Bookings, { bookings: [], locale: "en", params: {}, pathname: "/app/bookings" } as never),
    );
    expect(empty.container.textContent).toContain("no bookings yet");
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    empty.container.querySelector("button")?.click();
    await flush();
    expect(empty.container.textContent).toContain("could not be loaded");
    empty.unmount();
  });

  it("cancels a booking from its detail page and reports failures", async () => {
    const app = makeApp();
    installFetch(app);
    await apiClient().request("POST /api/login", {
      body: { email: "mina@halls.example", password: "willow-branch" },
    });
    const booking = app.ctx.bookings[0] as (typeof app.ctx.bookings)[number];
    const { container, unmount } = mountPage(
      h(BookingDetail, {
        booking,
        locale: "en",
        params: { id: booking.id },
        pathname: "/x",
      } as never),
    );
    const cancelButton = container.querySelector("button");
    cancelButton?.click();
    cancelButton?.click();
    await flush();
    expect(container.textContent).toContain("cancelled");
    expect(container.querySelector("button")).toBeNull();
    unmount();
    const again = { ...booking, status: "confirmed" as const };
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    const second = mountPage(
      h(BookingDetail, {
        booking: again,
        locale: "en",
        params: { id: booking.id },
        pathname: "/x",
      } as never),
    );
    second.container.querySelector("button")?.click();
    await flush();
    expect(second.container.textContent).toContain("could not be loaded");
    second.unmount();
  });
  it("offers sign-in again when the session expires during booking", async () => {
    const app = makeApp();
    installFetch(app);
    const hall = halls[0] as (typeof halls)[number];
    const { container, unmount } = mountPage(
      h(HallDetail, {
        hall,
        locale: "en",
        params: { id: "willow" },
        pathname: "/app/halls/willow",
      } as never),
    );
    expect(container.querySelector("img")?.getAttribute("srcset")).toContain("halls-640w");
    setValue(container.querySelectorAll("input")[1] as HTMLInputElement, "Late meeting");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("session has expired");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "/login?next=%2Fapp%2Fhalls%2Fwillow",
    );
    unmount();
  });

  it("offers sign-in again when the session expires during cancel", async () => {
    const app = makeApp();
    installFetch(app);
    const booking = app.ctx.bookings[0] as (typeof app.ctx.bookings)[number];
    const { container, unmount } = mountPage(
      h(BookingDetail, {
        booking,
        locale: "en",
        params: { id: booking.id },
        pathname: "/app/bookings/booking-1",
      } as never),
    );
    container.querySelector("button")?.click();
    await flush();
    expect(container.textContent).toContain("session has expired");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "/login?next=%2Fapp%2Fbookings%2Fbooking-1",
    );
    unmount();
  });

  it("returns to login when sign-out finds an expired session", async () => {
    const app = makeApp();
    installFetch(app);
    const navigateEvents: string[] = [];
    const listener = (event: Event): void => {
      navigateEvents.push((event as CustomEvent<{ url: string }>).detail.url);
    };
    globalThis.addEventListener("kamski:navigate", listener);
    try {
      const { container, unmount } = mountPage(
        h(Bookings, { bookings: [], locale: "en", params: {}, pathname: "/app/bookings" } as never),
      );
      container.querySelector("button")?.click();
      await flush();
      expect(navigateEvents).toEqual(["/login?next=%2Fapp%2Fbookings"]);
      unmount();
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });
});

describe("validation messages in the page locale", () => {
  it("renders the Japanese dictionary override on a Japanese page", async () => {
    const app = makeApp();
    installFetch(app);
    document.documentElement.lang = "ja";
    try {
      const error: unknown = await apiClient()
        .request("POST /api/login", { body: { email: "a", password: "x" } })
        .then(
          () => null,
          (error_: unknown) => error_,
        );
      const issues = (error as { issues: { message: string }[] }).issues;
      expect(issues.map((issue) => issue.message)).toContain(
        "email はメールアドレスでなければなりません",
      );
    } finally {
      document.documentElement.lang = "";
    }
  });

  it("renders the English standard message on an English page", async () => {
    const app = makeApp();
    installFetch(app);
    document.documentElement.lang = "en";
    try {
      const error: unknown = await apiClient()
        .request("POST /api/login", { body: { email: "a", password: "x" } })
        .then(
          () => null,
          (error_: unknown) => error_,
        );
      const issues = (error as { issues: { message: string }[] }).issues;
      expect(issues.map((issue) => issue.message)).toContain("email must be an email address");
    } finally {
      document.documentElement.lang = "";
    }
  });
});
