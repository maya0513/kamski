// @vitest-environment happy-dom
import { loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, { load as homeLoad } from "../routes/index.tsx";
import LoginPage from "../routes/login.tsx";
import SubmitPage from "../routes/submit.tsx";
import { loadContext } from "./helpers.ts";

describe("photo list page", () => {
  it("loads the posts for SSR and renders the seed samples", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext({ ctx })));
    expect(props.posts).toHaveLength(2);
    const html = renderToString(<HomePage {...props} />);
    expect(html).toContain("Photo Desk");
    expect(html).toContain("Harbor at dawn");
    expect(html).toContain("First light over the harbour");
    expect(html).toContain("Featured.");
    expect(html).toContain("Edition of 25.");
    expect(html).toContain("Studio still life");
    expect(html).toContain("Standard.");
    expect(html).toContain("Open edition.");
    expect(html).toContain("harbor-dawn.png");
  });

  it("renders the empty state and a submitted post without a sample image", () => {
    expect(renderToString(<HomePage posts={[]} />)).toContain("No photos yet.");
    const html = renderToString(
      <HomePage
        posts={[
          {
            caption: "",
            contact: "rin@example.org",
            editionSize: null,
            featured: false,
            id: "post-3",
            image: null,
            photoName: "market.png",
            photoSize: 4,
            photoType: "image/png",
            photographer: "Rin Sato",
            receivedAt: "2026-12-01T00:00:00.000Z",
            submittedBy: "Theo Lane",
            title: "Night market",
          },
        ]}
      />,
    );
    expect(html).toContain("Night market");
    expect(html).toContain("market.png (4 bytes, image/png)");
  });
});

describe("shell pages", () => {
  it("renders the submit and login pages", () => {
    expect(renderToString(<SubmitPage />)).toContain("Submit a photo");
    expect(renderToString(<LoginPage />)).toContain("Demo accounts");
    expect(renderToString(<LoginPage />)).toContain("editor@photodesk.example");
  });

  it("renders the custom error pages and the layout", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — out of frame");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout params={{}} slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain("Latest photos");
  });
});
