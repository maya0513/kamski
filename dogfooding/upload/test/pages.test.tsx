// @vitest-environment happy-dom
import { loadContext, loadProps } from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { imageManifest } from "#kamski/images";

function renderPage(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(
    <ImageContext.Provider value={imageManifest}>{node}</ImageContext.Provider>,
  );
}
import { describe, expect, it } from "vitest";
import { makeCtx } from "./test-helpers.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, { page as pageDeclaration1 } from "../routes/index.tsx";
const homeLoad = pageDeclaration1.load as NonNullable<typeof pageDeclaration1.load>;
import LoginPage from "../routes/login.tsx";
import SubmitPage from "../routes/submit.tsx";

describe("photo list page", () => {
  it("loads the posts for SSR and renders the seed samples", () => {
    const ctx = makeCtx();
    const props = loadProps(homeLoad(loadContext(ctx)));
    expect(props.posts).toHaveLength(2);
    const html = renderPage(
      <HomePage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Photo Desk");
    expect(html).toContain("Harbor at dawn");
    expect(html).toContain("First light over the harbour");
    expect(html).toContain("Featured.");
    expect(html).toContain("Edition of 25.");
    expect(html).toContain("Studio still life");
    expect(html).toContain("Standard.");
    expect(html).toContain("Open edition.");
    expect(html).toContain("harbor-dawn.png");
    expect(html).toContain("1600×900");
    expect(html).toContain("Desk ledger");
    expect(html).toContain("Pocket desk note");
    expect(html).toContain("Desk clock");
  });

  it("renders the empty state and a submitted post without a sample image", () => {
    expect(
      renderPage(<HomePage locale="en" params={{}} pathname="/" posts={[]} searchParams={{}} />),
    ).toContain("No photos yet.");
    const html = renderPage(
      <HomePage
        locale="en"
        params={{}}
        pathname="/"
        posts={[
          {
            batchId: "batch-1",
            caption: "",
            contact: "rin@example.org",
            editionSize: null,
            featured: false,
            height: 900,
            id: "post-3",
            image: null,
            photoName: "market.png",
            photoSize: 4,
            photoType: "image/png",
            photographer: "Rin Sato",
            receivedAt: "2026-12-01T00:00:00.000Z",
            submittedBy: "Theo Lane",
            thumbnailHeight: 320,
            thumbnailWidth: 320,
            title: "Night market",
            width: 900,
          },
        ]}
        searchParams={{}}
      />,
    );
    expect(html).toContain("Night market");
    expect(html).toContain("market.png (4 bytes, image/png, 900×900; thumbnail 320×320)");
    expect(html).toContain("/api/thumbnail/post-3");
    expect(html).toContain("Part of batch-1.");
  });
});

describe("shell pages", () => {
  it("renders the submit and login pages", () => {
    expect(renderPage(<SubmitPage />)).toContain("Submit a photo");
    expect(renderPage(<SubmitPage />)).toContain("Submit a batch");
    expect(renderPage(<SubmitPage />)).toContain("900 KB");
    expect(
      renderPage(
        <LoginPage locale="en" next="/submit" params={{}} pathname="/login" searchParams={{}} />,
      ),
    ).toContain("Demo accounts");
    expect(
      renderPage(
        <LoginPage locale="en" next={undefined} params={{}} pathname="/login" searchParams={{}} />,
      ),
    ).toContain("editor@photodesk.example");
  });

  it("renders the custom error pages and the layout", () => {
    expect(renderPage(<NotFoundPage />)).toContain("404 — out of frame");
    expect(renderPage(<ErrorPage />)).toContain("500");
    const html = renderPage(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain("Latest photos");
  });
});
