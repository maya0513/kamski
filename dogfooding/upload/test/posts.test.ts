import { describe, expect, it } from "vitest";
import { jpegBytes, pngBytes } from "./image-fixtures.ts";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

function postForm(fields: {
  caption?: string;
  contact?: string;
  editionSize?: string;
  featured?: string;
  photo?: File;
  photographer?: string;
  title?: string;
}): FormData {
  const data = new FormData();
  data.set("title", fields.title ?? "Night market");
  data.set("photographer", fields.photographer ?? "Rin Sato");
  data.set("contact", fields.contact ?? "rin@example.org");
  if (fields.caption !== undefined) {
    data.set("caption", fields.caption);
  }
  if (fields.editionSize !== undefined) {
    data.set("editionSize", fields.editionSize);
  }
  if (fields.featured !== undefined) {
    data.set("featured", fields.featured);
  }
  data.set(
    "photo",
    fields.photo ?? new File([pngBytes(900, 900) as BlobPart], "market.png", { type: "image/png" }),
  );
  return data;
}

async function signedIn(app: TestApp) {
  return logIn(app, "contributor@photodesk.example", "aperture");
}

describe("photo submission endpoint", () => {
  it("rejects anonymous submissions", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/posts", { formData: postForm({}) });
    expect(response.status).toBe(401);
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("rejects submissions without a CSRF token", async () => {
    const app = makeApp();
    const { cookie } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", { cookie, formData: postForm({}) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("accepts a valid submission and records it", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ caption: "Lanterns after rain." }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      id: string;
      photoName: string;
      photoSize: number;
      submittedBy: string;
      title: string;
    };
    expect(body.id).toBe("post-3");
    expect(body.photoName).toBe("market.png");
    expect(body.photoSize).toBe(64);
    expect(body.submittedBy).toBe("Theo Lane");
    expect(body.title).toBe("Night market");
    expect(app.ctx.posts).toHaveLength(3);
    expect(app.ctx.posts[2]?.caption).toBe("Lanterns after rain.");
    expect(app.ctx.posts[2]?.image).toBeNull();
  });

  it("coerces an edition size and a featured flag from form strings", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ editionSize: "25", featured: "on" }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { editionSize: number | null; featured: boolean };
    expect(body.editionSize).toBe(25);
    expect(body.featured).toBe(true);
    expect(app.ctx.posts[2]?.editionSize).toBe(25);
    expect(app.ctx.posts[2]?.featured).toBe(true);
  });

  it("records an open edition, no caption, and no featured flag when they are absent", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({}),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { editionSize: number | null; featured: boolean };
    expect(body.editionSize).toBeNull();
    expect(body.featured).toBe(false);
    expect(app.ctx.posts[2]?.caption).toBe("");
    expect(app.ctx.posts[2]?.editionSize).toBeNull();
    expect(app.ctx.posts[2]?.featured).toBe(false);
  });

  it("accepts an explicit false for the featured flag", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ featured: "false" }),
    });
    expect(response.status).toBe(200);
    expect(app.ctx.posts[2]?.featured).toBe(false);
  });

  it("accepts the edition size boundaries", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    for (const editionSize of ["1", "1000"]) {
      const response = await call(app, "POST", "/api/posts", {
        cookie,
        csrf,
        formData: postForm({ editionSize }),
      });
      expect(response.status).toBe(200);
    }
    expect(app.ctx.posts[2]?.editionSize).toBe(1);
    expect(app.ctx.posts[3]?.editionSize).toBe(1000);
  });

  it("rejects a non-numeric edition size", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ editionSize: "abc" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("editionSize"))).toBe(true);
  });

  it("rejects a blank edition size instead of treating it as absent", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ editionSize: "" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("editionSize"))).toBe(true);
  });

  it("rejects edition sizes below, above, and between integers", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    for (const editionSize of ["0", "-3", "1001", "1.5"]) {
      const response = await call(app, "POST", "/api/posts", {
        cookie,
        csrf,
        formData: postForm({ editionSize }),
      });
      expect(response.status).toBe(400);
    }
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("rejects an unrecognised featured flag", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ featured: "maybe" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("featured"))).toBe(true);
  });

  it("rejects a contact without an @", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({ contact: "not-an-email" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: string[] }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((issue) => issue.path.includes("contact"))).toBe(true);
  });

  it("rejects an empty title and an empty photographer", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    for (const formData of [postForm({ title: "" }), postForm({ photographer: "" })]) {
      const response = await call(app, "POST", "/api/posts", { cookie, csrf, formData });
      expect(response.status).toBe(400);
    }
  });

  it("accepts a JPEG photo", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File([jpegBytes(800, 600) as BlobPart], "market.jpg", { type: "image/jpeg" }),
      }),
    });
    expect(response.status).toBe(200);
    expect(app.ctx.posts[2]?.photoType).toBe("image/jpeg");
    expect(app.ctx.posts[2]?.width).toBe(800);
    expect(app.ctx.posts[2]?.thumbnailHeight).toBe(240);
  });

  it("rejects a photo of the wrong type", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File(["plain text"], "market.txt", { type: "text/plain" }),
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("photo"))).toBe(true);
  });

  it("accepts a photo exactly at the size limit", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File([pngBytes(1600, 900, 4_000_000) as BlobPart], "limit.png", {
          type: "image/png",
        }),
      }),
    });
    expect(response.status).toBe(200);
    expect(app.ctx.posts[2]?.photoSize).toBe(4_000_000);
    expect(app.ctx.posts[2]?.width).toBe(1600);
  });

  it("rejects an oversized photo", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File([pngBytes(1600, 900, 4_000_001) as BlobPart], "big.png", {
          type: "image/png",
        }),
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("photo"))).toBe(true);
  });

  it("rejects a photo whose bytes are not the declared image", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File([new Uint8Array(64)], "fake.png", { type: "image/png" }),
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "unreadable_image", field: "photo" });
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("answers 413 when the whole body passes the framework limit", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts", {
      cookie,
      csrf,
      formData: postForm({
        photo: new File([pngBytes(1600, 900, 10_100_000) as BlobPart], "huge.png", {
          type: "image/png",
        }),
      }),
    });
    expect(response.status).toBe(413);
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("rejects a submission without a photo", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const data = new FormData();
    data.set("title", "Night market");
    data.set("photographer", "Rin Sato");
    data.set("contact", "rin@example.org");
    const response = await call(app, "POST", "/api/posts", { cookie, csrf, formData: data });
    expect(response.status).toBe(400);
  });
});
