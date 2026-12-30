// @vitest-environment happy-dom
import {
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
} from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import middleware from "../routes/_middleware.ts";
import AccountPage, { page as pageDeclaration35 } from "../routes/account.tsx";
const accountLoad = pageDeclaration35.load as NonNullable<typeof pageDeclaration35.load>;
import ApiDocsPage from "../routes/api-docs.tsx";
import AuthorPage, { page as pageDeclaration36 } from "../routes/authors/[id].tsx";
const authorPaths = pageDeclaration36.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const authorLoad = pageDeclaration36.load as NonNullable<typeof pageDeclaration36.load>;
const authorTitle = pageDeclaration36.title as (...args: any[]) => any;
import AuthorsPage from "../routes/authors/index.tsx";
import BookPage, { page as pageDeclaration37 } from "../routes/books/[slug].tsx";
const bookLoad = pageDeclaration37.load as NonNullable<typeof pageDeclaration37.load>;
const bookTitle = pageDeclaration37.title as (...args: any[]) => any;
import BooksPage, { page as pageDeclaration38 } from "../routes/books/index.tsx";
const booksLoad = pageDeclaration38.load as NonNullable<typeof pageDeclaration38.load>;
import CategoryPage, { page as pageDeclaration39 } from "../routes/categories/[id].tsx";
const categoryPaths = pageDeclaration39.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const categoryLoad = pageDeclaration39.load as NonNullable<typeof pageDeclaration39.load>;
const categoryMeta = pageDeclaration39.meta as (...args: any[]) => any;
const categoryTitle = pageDeclaration39.title as (...args: any[]) => any;
import DeskPage, { page as pageDeclaration40 } from "../routes/desk.tsx";
const deskLoad = pageDeclaration40.load as NonNullable<typeof pageDeclaration40.load>;
import HomePage, { page as pageDeclaration41 } from "../routes/index.tsx";
const homeLoad = pageDeclaration41.load as NonNullable<typeof pageDeclaration41.load>;
import LoginPage, { page as loginDeclaration } from "../routes/login.tsx";
const loginLoad = loginDeclaration.load as NonNullable<typeof loginDeclaration.load>;
import { planOverdueNotices } from "../server/notifications.ts";
import { authedRequest, directSession, makeApp } from "./test-helpers.ts";

describe("home and shell pages", () => {
  it("loads catalog counts and renders the home page", () => {
    const ctx = makeApp().ctx;
    const props = loadProps(homeLoad(loadContext(ctx)));
    expect(props.books).toBe(18);
    expect(props.authors).toBe(6);
    expect(props.newest.map((book) => book.slug)).toEqual([
      "signal-in-the-ice",
      "the-night-train-picnic",
      "the-locked-reading-room",
    ]);
    const html = renderToString(
      <HomePage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Maple Street Library");
    expect(html).toContain("Newest on the shelves");
    expect(html).toContain('href="/categories/mystery"');
  });

  it("renders the API guide, login page, error pages, and layout", () => {
    expect(renderToString(<ApiDocsPage />)).toContain("/openapi.json");
    const loginProps = loadProps(
      loginLoad(
        loadContext(makeApp().ctx, {
          searchParams: { next: "/desk" },
        }),
      ),
    );
    expect(loginProps.next).toBe("/desk");
    expect(loadProps(loginLoad(loadContext(makeApp().ctx))).next).toBeUndefined();
    expect(
      renderToString(
        <LoginPage {...loginProps} locale="en" params={{}} pathname="/login" searchParams={{}} />,
      ),
    ).toContain("librarian@library.example");
    expect(renderToString(<NotFoundPage />)).toContain("404");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain("Maple Street Library");
  });

  it("redirects the legacy catalog path and stamps other responses", async () => {
    const redirect = await middleware(
      new Request("http://localhost/catalog"),
      async () => new Response("next"),
    );
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get("location")).toBe("/books");
    const stamped = await middleware(
      new Request("http://localhost/books"),
      async () => new Response("next"),
    );
    expect(stamped.headers.get("x-maple-street-library")).toBe("dogfooding");
    expect(await stamped.text()).toBe("next");
  });
});

describe("book pages", () => {
  it("lists books with availability and filters from the query", () => {
    const app = makeApp();
    const all = loadProps(
      booksLoad(
        loadContext(app.ctx, { searchParams: { available: false, sort: "title" as const } }),
      ),
    );
    expect(all.books).toHaveLength(18);
    expect(all.sort).toBe("title");
    const html = renderToString(
      <BooksPage
        {...all}
        locale="en"
        params={{}}
        pathname="/"
        searchParams={{ available: false, sort: "title" }}
      />,
    );
    expect(html).toContain("18 of 18 titles shown");
    expect(html).toContain("all copies out");
    expect(html).toContain("1 waiting");
    const filtered = loadProps(
      booksLoad(
        loadContext(app.ctx, {
          searchParams: { available: true, category: "mystery", sort: "year" as const },
        }),
      ),
    );
    expect(filtered.books.map((book) => book.slug)).toEqual([
      "the-locked-reading-room",
      "the-missing-manuscript",
    ]);
    expect(filtered.availableOnly).toBe(true);
    expect(filtered.category).toBe("mystery");
    const searched = loadProps(
      booksLoad(
        loadContext(app.ctx, {
          searchParams: {
            author: "aoi-tanaka",
            available: false,
            q: "harbor",
            sort: "author" as const,
          },
        }),
      ),
    );
    expect(searched.books).toHaveLength(2);
    expect(searched.q).toBe("harbor");
  });

  it("renders a book detail with series, queue, and cache note", () => {
    const app = makeApp();
    const props = loadProps(bookLoad(loadContext(app.ctx, { params: { slug: "the-last-ferry" } })));
    expect(props.book.available).toBe(0);
    expect(bookTitle(props)).toBe("The Last Ferry — Maple Street Library");
    const html = renderToString(
      <BookPage {...props} locale="en" params={{ slug: "book" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Harbor Nights, volume 1");
    expect(html).toContain("All copies are out or held for a reservation");
    expect(html).toContain("1 in the reservation queue");
    expect(html).toContain("cached with the tag");
  });

  it("renders an available standalone book and answers notFound for unknown slugs", () => {
    const app = makeApp();
    const props = loadProps(bookLoad(loadContext(app.ctx, { params: { slug: "salt-and-cedar" } })));
    const html = renderToString(
      <BookPage {...props} locale="en" params={{ slug: "book" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("2 on the shelf");
    expect(html).not.toContain("volume");
    const missing = bookLoad(loadContext(app.ctx, { params: { slug: "teapot" } }));
    expect(isNotFoundResult(missing)).toBe(true);
  });
});

describe("author and category pages", () => {
  it("expands static paths and renders author pages", () => {
    const app = makeApp();
    const paths = authorPaths({ ctx: app.ctx, locale: "en" });
    expect(paths).toHaveLength(6);
    expect(paths[0]).toEqual({ params: { id: "aoi-tanaka" } });
    const props = loadProps(authorLoad(loadContext(app.ctx, { params: { id: "aoi-tanaka" } })));
    expect(authorTitle(props)).toBe("Aoi Tanaka — Maple Street Library");
    const html = renderToString(
      <AuthorPage
        {...props}
        locale="en"
        params={{ id: "item-1" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("Born 1978");
    expect(html).toContain("Harbor Nights 1");
    expect(renderToString(<AuthorsPage />)).toContain("3 titles on our shelves");
    expect(isNotFoundResult(authorLoad(loadContext(app.ctx, { params: { id: "nobody" } })))).toBe(
      true,
    );
  });

  it("expands static paths and renders parent and child categories", () => {
    const app = makeApp();
    const paths = categoryPaths({ ctx: app.ctx, locale: "en" });
    expect(paths).toHaveLength(9);
    const parent = loadProps(categoryLoad(loadContext(app.ctx, { params: { id: "fiction" } })));
    expect(categoryTitle(parent)).toBe("Fiction — Maple Street Library");
    expect(categoryMeta(parent).description).toContain("Novels");
    const parentHtml = renderToString(
      <CategoryPage
        {...parent}
        locale="en"
        params={{ id: "item-1" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(parentHtml).toContain("9 titles in this category");
    expect(parentHtml).toContain('href="/categories/mystery"');
    const child = loadProps(categoryLoad(loadContext(app.ctx, { params: { id: "mystery" } })));
    const childHtml = renderToString(
      <CategoryPage
        {...child}
        locale="en"
        params={{ id: "item-1" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(childHtml).toContain("3 titles in this category");
    expect(childHtml).toContain('href="/categories/fiction"');
    const single = loadProps(
      categoryLoad(loadContext(app.ctx, { params: { id: "picture-books" } })),
    );
    expect(
      renderToString(
        <CategoryPage
          {...single}
          locale="en"
          params={{ id: "item-1" }}
          pathname="/"
          searchParams={{}}
        />,
      ),
    ).toContain("3 titles in this category");
    expect(
      isNotFoundResult(categoryLoad(loadContext(app.ctx, { params: { id: "outdoor" } }))),
    ).toBe(true);
  });
});

describe("account page", () => {
  it("redirects anonymous visitors to the login page", async () => {
    const app = makeApp();
    const result = await accountLoad(
      loadContext(app.ctx, { request: new Request("http://localhost/account") }),
    );
    expect(isRedirectResult(result)).toBe(true);
    if (isRedirectResult(result)) {
      expect(result.url).toBe("/login?next=%2Faccount");
    }
  });

  it("renders loans and reservations for a member", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@library.example");
    const props = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", mina.cookie) })),
    );
    expect(props.name).toBe("Mina Sato");
    const html = renderToString(
      <AccountPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Signed in as Mina Sato (member)");
    expect(html).toContain("6 days overdue (fine so far ¥120)");
    expect(html).toContain("number 1 in queue");
    expect(html).toContain("held at the desk until 2026-12-15");
  });

  it("renders returned loans and empty states", async () => {
    const app = makeApp();
    const theo = await directSession(app, "theo@library.example");
    const props = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", theo.cookie) })),
    );
    const html = renderToString(
      <AccountPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("returned 2026-11-29");
    const closed = app.ctx.circulation.reservations[0];
    if (closed === undefined) {
      throw new Error("expected a reservation");
    }
    closed.status = "cancelled";
    const withClosed = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", theo.cookie) })),
    );
    expect(
      renderToString(
        <AccountPage {...withClosed} locale="en" params={{}} pathname="/" searchParams={{}} />,
      ),
    ).toContain("cancelled");
    const librarian = await directSession(app, "librarian@library.example");
    const empty = loadProps(
      await accountLoad(
        loadContext(app.ctx, { request: authedRequest("/account", librarian.cookie) }),
      ),
    );
    const emptyHtml = renderToString(
      <AccountPage {...empty} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(emptyHtml).toContain("No loans yet");
    expect(emptyHtml).toContain("No reservations.");
  });
});

describe("desk page", () => {
  it("redirects anonymous visitors to login and members to home", async () => {
    const app = makeApp();
    const anonymous = await deskLoad(
      loadContext(app.ctx, { request: new Request("http://localhost/desk") }),
    );
    expect(isRedirectResult(anonymous)).toBe(true);
    if (isRedirectResult(anonymous)) {
      expect(anonymous.url).toBe("/login?next=%2Fdesk");
    }
    const mina = await directSession(app, "mina@library.example");
    const memberResult = await deskLoad(
      loadContext(app.ctx, { request: authedRequest("/desk", mina.cookie) }),
    );
    expect(isRedirectResult(memberResult)).toBe(true);
    if (isRedirectResult(memberResult)) {
      expect(memberResult.url).toBe("/");
    }
  });

  it("renders active loans, overdue count, and reservations for a librarian", async () => {
    const app = makeApp();
    const librarian = await directSession(app, "librarian@library.example");
    const props = loadProps(
      await deskLoad(loadContext(app.ctx, { request: authedRequest("/desk", librarian.cookie) })),
    );
    expect(props.today).toBe("2026-12-13");
    expect(props.overdue).toBe(1);
    const html = renderToString(
      <DeskPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Circulation desk");
    expect(html).toContain("3 active loans, 1 overdue, 3 open reservations");
    expect(html).toContain("Mina Sato, due 2026-12-07, 6 days overdue");
    expect(html).toContain("Theo Lind, waiting number 1");
    expect(html).toContain("Mina Sato, ready until 2026-12-15");
  });

  it("falls back to the user id for loans by unknown users", async () => {
    const app = makeApp();
    const loan = app.ctx.circulation.loans[0];
    if (loan === undefined) {
      throw new Error("expected a loan");
    }
    loan.userId = "u-ghost";
    const librarian = await directSession(app, "librarian@library.example");
    const props = loadProps(
      await deskLoad(loadContext(app.ctx, { request: authedRequest("/desk", librarian.cookie) })),
    );
    expect(props.loans[0]?.userName).toBe("u-ghost");
  });

  it("renders empty desk states when nothing is out", async () => {
    const app = makeApp();
    app.ctx.circulation.loans = [];
    app.ctx.circulation.reservations = [];
    const librarian = await directSession(app, "librarian@library.example");
    const props = loadProps(
      await deskLoad(loadContext(app.ctx, { request: authedRequest("/desk", librarian.cookie) })),
    );
    const html = renderToString(
      <DeskPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Nothing is out.");
    expect(html).toContain("No open reservations.");
    expect(html).toContain("No overdue notices in the outbox.");
  });

  it("renders the overdue notice outbox with counts and last errors", async () => {
    const app = makeApp();
    await planOverdueNotices(
      app.ctx.outbox,
      app.ctx.notices,
      app.ctx.circulation,
      app.ctx.books,
      app.ctx.users,
      "2026-12-13",
    );
    const librarian = await directSession(app, "librarian@library.example");
    const props = loadProps(
      await deskLoad(loadContext(app.ctx, { request: authedRequest("/desk", librarian.cookie) })),
    );
    const html = renderToString(
      <DeskPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("1 pending, 0 failed, 0 sent, 0 cancelled.");
    expect(html).toContain(
      "The Last Ferry — Mina Sato (mina@library.example), due 2026-12-07, pending, 0 attempts",
    );
    const entry = (await app.ctx.outbox.list())[0];
    if (entry === undefined) {
      throw new Error("expected an outbox entry");
    }
    const { claimed } = await app.ctx.outbox.claimDue(
      Date.parse("2026-12-13T00:00:00Z"),
      1,
      60_000,
    );
    await app.ctx.outbox.completeClaim(
      entry.id,
      claimed[0]?.leaseToken as string,
      { error: "mailbox unavailable", kind: "failed", nextAttemptAt: null },
      false,
      Date.parse("2026-12-13T00:00:00Z"),
    );
    const failedProps = loadProps(
      await deskLoad(loadContext(app.ctx, { request: authedRequest("/desk", librarian.cookie) })),
    );
    const failedHtml = renderToString(
      <DeskPage {...failedProps} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(failedHtml).toContain("0 pending, 1 failed, 0 sent, 0 cancelled.");
    expect(failedHtml).toContain("failed, 1 attempts, last error: mailbox unavailable");
  });
});
