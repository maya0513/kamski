// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookActions } from "../islands/BookActions.tsx";
import { DeskActions } from "../islands/DeskActions.tsx";
import { LoanActions } from "../islands/LoanActions.tsx";
import { LoginForm } from "../islands/LoginForm.tsx";
import { ReservationActions } from "../islands/ReservationActions.tsx";
import {
  clearCookies,
  fieldError,
  flush,
  installFetch,
  mount,
  seedSignedInState,
  setValue,
  submitForm,
} from "./dom-helpers.ts";
import { makeApp } from "./test-helpers.ts";

beforeEach(() => {
  clearCookies();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  for (const button of container.querySelectorAll("button")) {
    if (button.textContent?.trim() === text) {
      return button;
    }
  }
  throw new Error(`no button with text ${text}`);
}

function loginInputs(container: HTMLElement): {
  email: HTMLInputElement;
  password: HTMLInputElement;
} {
  const email = container.querySelector<HTMLInputElement>('input[name="email"]');
  const password = container.querySelector<HTMLInputElement>('input[name="password"]');
  if (email === null || password === null) {
    throw new Error("login form missing");
  }
  return { email, password };
}

describe("LoginForm island", () => {
  it("signs in and receives the CSRF token cookie", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    const { email, password } = loginInputs(container);
    setValue(email, "librarian@library.example");
    setValue(password, "quiet-stacks");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed in as June Park (librarian).");
    });
    expect(readCsrfToken()).not.toBeNull();
  });

  it("returns to the next path after signing in", async () => {
    const app = makeApp();
    installFetch(app);
    globalThis.history.pushState(null, "", "/login?next=%2Fdesk");
    const assign = vi.fn();
    const original = globalThis.location;
    vi.stubGlobal("location", {
      assign,
      href: original.href,
      origin: original.origin,
      pathname: "/login",
      search: "?next=%2Fdesk",
    });
    try {
      const { container } = mount(<LoginForm next="/desk" />);
      await flush();
      const { email, password } = loginInputs(container);
      setValue(email, "librarian@library.example");
      setValue(password, "quiet-stacks");
      submitForm(container);
      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith("/desk");
      });
    } finally {
      vi.unstubAllGlobals();
      globalThis.history.pushState(null, "", "/login");
    }
  });

  it("signs out when a session exists", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed out.");
    });
    expect(readCsrfToken()).toBeNull();
  });

  it("reports bad credentials and per-field errors", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    submitForm(container);
    await flush();
    expect(fieldError(container, "email")).not.toBe("");
    expect(fieldError(container, "password")).not.toBe("");
    const { email, password } = loginInputs(container);
    setValue(email, "mina@library.example");
    setValue(password, "wrong");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Sign in failed.");
    });
  });

  it("reports rate limiting and other failures by their declared shape", async () => {
    let limited = true;
    const stub = async (): Promise<Response> =>
      limited
        ? Response.json(
            { error: "rate_limited" },
            { headers: { "retry-after": "30", "x-kamski-declared-error": "1" }, status: 429 },
          )
        : new Response("nope", { status: 500 });
    vi.stubGlobal("fetch", stub);
    const { container } = mount(<LoginForm />);
    await flush();
    const { email, password } = loginInputs(container);
    setValue(email, "mina@library.example");
    setValue(password, "wrong");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Too many attempts");
    });
    limited = false;
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Sign in failed. Please try again.");
    });
  });

  it("still clears the local token when sign out fails on the server", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const failingFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes("/api/logout")) {
        return new Response("nope", { status: 500 });
      }
      return jar.fetchStub(url, init);
    };
    vi.stubGlobal("fetch", failingFetch);
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await flush();
    expect(container.textContent).toContain("Sign out failed on the server");
    expect(readCsrfToken()).toBeNull();
  });
});

describe("BookActions island", () => {
  it("borrows an available book as a member", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "theo@library.example");
    const { container } = mount(<BookActions slug="slow-roads" />);
    await flush();
    buttonByText(container, "Borrow this book").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Borrowed. Due back on 2026-12-27.");
    });
  });

  it("reserves an unavailable book and reports queue position", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "librarian@library.example");
    const { container } = mount(<BookActions slug="the-last-ferry" />);
    await flush();
    buttonByText(container, "Reserve this book").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Reserved. You are number 2 in the queue.");
    });
  });

  it("reports borrow and reserve failures", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<BookActions slug="slow-roads" />);
    await flush();
    buttonByText(container, "Borrow this book").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Borrowing failed.");
    });
    buttonByText(container, "Reserve this book").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Reserving failed.");
    });
  });
});

describe("LoanActions island", () => {
  it("returns an overdue loan with its fine and renews another", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const first = mount(<LoanActions desk={false} loanId="loan-1" />);
    await flush();
    buttonByText(first.container, "Return").click();
    await vi.waitFor(() => {
      expect(first.container.textContent).toContain("Returned. Fine due: ¥120.");
    });
    const second = mount(<LoanActions desk={false} loanId="loan-3" />);
    await flush();
    buttonByText(second.container, "Renew").click();
    await vi.waitFor(() => {
      expect(second.container.textContent).toContain("Renewed. New due date: 2026-12-21.");
    });
  });

  it("returns on time without a fine", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "theo@library.example");
    const { container } = mount(<LoanActions desk={false} loanId="loan-2" />);
    await flush();
    buttonByText(container, "Return").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Returned. Thank you.");
    });
  });

  it("marks a loan lost from the desk", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "librarian@library.example");
    const { container } = mount(<LoanActions desk={true} loanId="loan-1" />);
    await flush();
    buttonByText(container, "Mark lost").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Marked lost. Fee due: ¥2120.");
    });
  });

  it("reports return, renew, and lost failures", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const member = mount(<LoanActions desk={false} loanId="loan-4" />);
    await flush();
    buttonByText(member.container, "Return").click();
    await vi.waitFor(() => {
      expect(member.container.textContent).toContain("Returning failed.");
    });
    buttonByText(member.container, "Renew").click();
    await vi.waitFor(() => {
      expect(member.container.textContent).toContain("Renewing failed.");
    });
    const desk = mount(<LoanActions desk={true} loanId="loan-1" />);
    await flush();
    buttonByText(desk.container, "Mark lost").click();
    await vi.waitFor(() => {
      expect(desk.container.textContent).toContain("Marking lost failed.");
    });
  });
});

describe("ReservationActions island", () => {
  it("cancels a reservation and reports failures", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "theo@library.example");
    const { container } = mount(<ReservationActions reservationId="reservation-1" />);
    await flush();
    buttonByText(container, "Cancel reservation").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Reservation cancelled.");
    });
    buttonByText(container, "Cancel reservation").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Cancelling failed.");
    });
  });
});

describe("DeskActions island", () => {
  it("invalidates the books tag as a librarian", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "librarian@library.example");
    const { container } = mount(<DeskActions />);
    await flush();
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain('Cache tag "books" invalidated.');
  });

  it("uses the edited tag value and reports failures for members", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const { container } = mount(<DeskActions />);
    await flush();
    const tag = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (tag === null) {
      throw new Error("tag input missing");
    }
    setValue(tag, "authors");
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain("Invalidation failed.");
  });

  it("queues overdue notices as a librarian", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "librarian@library.example");
    const { container } = mount(<DeskActions />);
    await flush();
    buttonByText(container, "Queue overdue notices").click();
    await flush();
    expect(container.textContent).toContain("Overdue notices queued.");
    await vi.waitFor(async () => {
      expect((await app.ctx.outbox.list())[0]?.status).toBe("sent");
    });
    expect(app.ctx.sentMessages).toHaveLength(1);
  });

  it("reports queueing failures for members", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@library.example");
    const { container } = mount(<DeskActions />);
    await flush();
    buttonByText(container, "Queue overdue notices").click();
    await flush();
    expect(container.textContent).toContain("Queueing failed.");
    expect(await app.ctx.outbox.list()).toHaveLength(0);
  });
});
