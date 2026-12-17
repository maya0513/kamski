import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

interface BookBody {
  available: number;
  queueLength: number;
  slug: string;
  title: string;
}

describe("public endpoints", () => {
  it("reports circulation sizes from the health endpoint", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      activeLoans: 3,
      books: 18,
      openReservations: 3,
      status: "ok",
    });
  });

  it("answers 404 for unknown paths", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("lists books sorted by title with live availability", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/books");
    const body = (await response.json()) as { items: BookBody[]; total: number };
    expect(body.total).toBe(18);
    expect(body.items[0]?.title).toBe("A Field Guide to Wetlands");
    const ferry = body.items.find((item) => item.slug === "the-last-ferry");
    expect(ferry?.available).toBe(0);
    expect(ferry?.queueLength).toBe(1);
    const dust = body.items.find((item) => item.slug === "a-study-in-dust");
    expect(dust?.available).toBe(0);
    expect(dust?.queueLength).toBe(0);
  });

  it("filters books by category, author, search, availability, and sort", async () => {
    const app = makeApp();
    const byParent = (await (await call(app, "GET", "/api/books?category=fiction")).json()) as {
      total: number;
    };
    expect(byParent.total).toBe(9);
    const bySub = (await (await call(app, "GET", "/api/books?category=mystery")).json()) as {
      total: number;
    };
    expect(bySub.total).toBe(3);
    const byAuthor = (await (await call(app, "GET", "/api/books?author=aoi-tanaka")).json()) as {
      total: number;
    };
    expect(byAuthor.total).toBe(3);
    const bySearch = (await (await call(app, "GET", "/api/books?q=HARBOR")).json()) as {
      items: BookBody[];
      total: number;
    };
    expect(bySearch.total).toBe(2);
    const bySeries = (await (await call(app, "GET", "/api/books?q=garden%20ships")).json()) as {
      total: number;
    };
    expect(bySeries.total).toBe(2);
    const available = (await (await call(app, "GET", "/api/books?available=true")).json()) as {
      items: BookBody[];
      total: number;
    };
    expect(available.total).toBe(15);
    expect(available.items.every((item) => item.available > 0)).toBe(true);
    const byYear = (await (await call(app, "GET", "/api/books?sort=year")).json()) as {
      items: BookBody[];
    };
    expect(byYear.items[0]?.slug).toBe("signal-in-the-ice");
    const byAuthorSort = (await (await call(app, "GET", "/api/books?sort=author")).json()) as {
      items: BookBody[];
    };
    expect(byAuthorSort.items[0]?.slug).toBe("salt-and-cedar");
    const unknownCategory = (await (
      await call(app, "GET", "/api/books?category=outdoor")
    ).json()) as { total: number };
    expect(unknownCategory.total).toBe(0);
  });

  it("answers one book or a 404 body, and validates the query", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/books/the-last-ferry");
    const body = (await response.json()) as BookBody & { authorName: string; seriesName: string };
    expect(body.authorName).toBe("Aoi Tanaka");
    expect(body.seriesName).toBe("Harbor Nights");
    const missing = await call(app, "GET", "/api/books/teapot");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "book_not_found" });
    expect((await call(app, "GET", "/api/books?sort=random")).status).toBe(400);
    expect((await call(app, "GET", "/api/books?available=maybe")).status).toBe(400);
  });

  it("lists authors and categories with book counts", async () => {
    const app = makeApp();
    const authorsBody = (await (await call(app, "GET", "/api/authors")).json()) as {
      items: { bookCount: number; id: string }[];
      total: number;
    };
    expect(authorsBody.total).toBe(6);
    expect(authorsBody.items[0]).toMatchObject({ bookCount: 3, id: "aoi-tanaka" });
    const categoriesBody = (await (await call(app, "GET", "/api/categories")).json()) as {
      items: { bookCount: number; id: string; parentName: string | null }[];
      total: number;
    };
    expect(categoriesBody.total).toBe(9);
    expect(categoriesBody.items.find((item) => item.id === "fiction")?.bookCount).toBe(9);
    expect(categoriesBody.items.find((item) => item.id === "mystery")?.parentName).toBe("Fiction");
    expect(categoriesBody.items.find((item) => item.id === "fiction")?.parentName).toBeNull();
  });
});

describe("member circulation endpoints", () => {
  it("borrows, renews, returns, and reserves through the desk rules", async () => {
    const app = makeApp();
    const theo = await logIn(app, "theo@library.example", "reading-card");
    const borrowed = await call(app, "POST", "/api/books/salt-and-cedar/borrow", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(borrowed.status).toBe(200);
    const loan = (await borrowed.json()) as { dueAt: string; id: string; status: string };
    expect(loan.dueAt).toBe("2026-12-27");
    expect(loan.status).toBe("active");
    const renewed = await call(app, "POST", `/api/loans/${loan.id}/renew`, {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(((await renewed.json()) as { dueAt: string }).dueAt).toBe("2027-01-03");
    const returned = await call(app, "POST", `/api/loans/${loan.id}/return`, {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(((await returned.json()) as { fineYen: number }).fineYen).toBe(0);
    const reserved = await call(app, "POST", "/api/books/the-last-ferry/reserve", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(reserved.status).toBe(409);
    expect(await reserved.json()).toEqual({ error: "already_reserved" });
  });

  it("returns an overdue loan with a fine and promotes the reservation", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const returned = await call(app, "POST", "/api/loans/loan-1/return", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    const body = (await returned.json()) as { fineYen: number; status: string };
    expect(body.fineYen).toBe(120);
    expect(body.status).toBe("returned");
    const theo = await logIn(app, "theo@library.example", "reading-card");
    const reservations = (await (
      await call(app, "GET", "/api/my/reservations", { cookie: theo.cookie })
    ).json()) as { items: { readyUntil: string; status: string }[] };
    expect(reservations.items[0]?.status).toBe("ready");
    expect(reservations.items[0]?.readyUntil).toBe("2026-12-16");
  });

  it("lists my loans and reservations with derived overdue state", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const loans = (await (
      await call(app, "GET", "/api/my/loans", { cookie: mina.cookie })
    ).json()) as { items: { daysOverdue: number; status: string }[]; total: number };
    expect(loans.total).toBe(2);
    expect(loans.items[0]?.status).toBe("overdue");
    expect(loans.items[0]?.daysOverdue).toBe(6);
    const reservations = (await (
      await call(app, "GET", "/api/my/reservations", { cookie: mina.cookie })
    ).json()) as { items: { status: string }[]; total: number };
    expect(reservations.total).toBe(2);
    expect(reservations.items.map((item) => item.status)).toEqual(["waiting", "ready"]);
  });

  it("cancels a reservation and rejects closed ones", async () => {
    const app = makeApp();
    const theo = await logIn(app, "theo@library.example", "reading-card");
    const cancelled = await call(app, "POST", "/api/reservations/reservation-1/cancel", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(((await cancelled.json()) as { status: string }).status).toBe("cancelled");
    const again = await call(app, "POST", "/api/reservations/reservation-1/cancel", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(again.status).toBe(409);
  });

  it("maps circulation failures to status codes", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const missing = await call(app, "POST", "/api/books/nope/borrow", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(missing.status).toBe(404);
    const unavailable = await call(app, "POST", "/api/books/orbit-of-bees/borrow", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(unavailable.status).toBe(409);
    expect(await unavailable.json()).toEqual({ error: "not_available" });
    const otherLoan = await call(app, "POST", "/api/loans/loan-2/return", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(otherLoan.status).toBe(403);
    const shelf = await call(app, "POST", "/api/books/slow-roads/reserve", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(shelf.status).toBe(409);
    expect(await shelf.json()).toEqual({ error: "available_to_borrow" });
  });
});

describe("librarian endpoints", () => {
  it("shows the desk overview and marks a loan lost", async () => {
    const app = makeApp();
    const librarian = await logIn(app, "librarian@library.example", "quiet-stacks");
    const desk = (await (
      await call(app, "GET", "/api/desk", { cookie: librarian.cookie })
    ).json()) as {
      activeLoans: number;
      loans: unknown[];
      openReservations: number;
      overdueLoans: number;
      reservations: unknown[];
    };
    expect(desk.activeLoans).toBe(3);
    expect(desk.overdueLoans).toBe(1);
    expect(desk.openReservations).toBe(3);
    expect(desk.loans).toHaveLength(3);
    expect(desk.reservations).toHaveLength(3);
    const lost = await call(app, "POST", "/api/loans/loan-1/lost", {
      cookie: librarian.cookie,
      csrf: librarian.csrf,
    });
    const body = (await lost.json()) as { fineYen: number; status: string };
    expect(body.fineYen).toBe(2120);
    expect(body.status).toBe("lost");
    const missing = await call(app, "POST", "/api/loans/loan-99/lost", {
      cookie: librarian.cookie,
      csrf: librarian.csrf,
    });
    expect(missing.status).toBe(404);
  });

  it("forbids members from the desk, lost marking, and cache invalidation", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    expect((await call(app, "GET", "/api/desk", { cookie: mina.cookie })).status).toBe(403);
    expect(
      (
        await call(app, "POST", "/api/loans/loan-1/lost", {
          cookie: mina.cookie,
          csrf: mina.csrf,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(app, "POST", "/api/admin/cache/invalidate", {
          body: { tag: "books" },
          cookie: mina.cookie,
          csrf: mina.csrf,
        })
      ).status,
    ).toBe(403);
  });

  it("invalidates the books cache tag as a librarian", async () => {
    const app = makeApp();
    const librarian = await logIn(app, "librarian@library.example", "quiet-stacks");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "books" },
      cookie: librarian.cookie,
      csrf: librarian.csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, tag: "books" });
  });
});
