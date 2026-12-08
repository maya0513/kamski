import { describe, expect, it } from "vitest";
import { adminRequirement, sessionRequirement } from "../auth.ts";
import { authedRequest, call, logIn, makeApp } from "./helpers.ts";

function appraisalForm(fields: {
  contact?: string;
  fossilName?: string;
  note?: string;
  photo?: File;
  submitter?: string;
}): FormData {
  const data = new FormData();
  data.set("submitter", fields.submitter ?? "Rin Sato");
  data.set("contact", fields.contact ?? "rin@example.org");
  data.set("fossilName", fields.fossilName ?? "a very round dinosaur");
  if (fields.note !== undefined) {
    data.set("note", fields.note);
  }
  data.set(
    "photo",
    fields.photo ??
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
  );
  return data;
}

describe("appraisal upload endpoint", () => {
  it("accepts a valid submission and records it", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/appraisals", { formData: appraisalForm({}) });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; photoName: string; photoSize: number };
    expect(body.id).toBe("appraisal-1");
    expect(body.photoName).toBe("find.png");
    expect(body.photoSize).toBe(4);
    expect(app.ctx.appraisals).toHaveLength(1);
    expect(app.ctx.appraisals[0]?.note).toBe("");
  });

  it("stores the optional note when given", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/appraisals", {
      formData: appraisalForm({ note: "Found near the river." }),
    });
    expect(response.status).toBe(200);
    expect(app.ctx.appraisals[0]?.note).toBe("Found near the river.");
  });

  it("rejects a contact without an @", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/appraisals", {
      formData: appraisalForm({ contact: "not-an-email" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: string[] }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((issue) => issue.path.includes("contact"))).toBe(true);
  });

  it("rejects a photo of the wrong type", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/appraisals", {
      formData: appraisalForm({
        photo: new File(["plain text"], "find.txt", { type: "text/plain" }),
      }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("photo"))).toBe(true);
  });

  it("rejects an oversized photo", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/appraisals", {
      formData: appraisalForm({
        photo: new File([new Uint8Array(200_001)], "big.png", { type: "image/png" }),
      }),
    });
    expect(response.status).toBe(400);
  });

  it("rejects a submission without a photo", async () => {
    const app = makeApp();
    const data = new FormData();
    data.set("submitter", "Rin Sato");
    data.set("contact", "rin@example.org");
    data.set("fossilName", "a tooth");
    const response = await call(app, "POST", "/api/appraisals", { formData: data });
    expect(response.status).toBe(400);
  });
});

describe("dig event stream endpoint", () => {
  it("streams discovery events as server-sent events", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/dig/events");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    if (response.body === null) {
      throw new Error("expected a streaming body");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("a triceratops frill fragment")) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
    expect(text).toContain("event: discovery");
    expect(text).toContain("a tyrannosaurus tooth");
    expect(text).toContain("a triceratops frill fragment");
  });
});

describe("admin requirement in isolation", () => {
  it("rejects requests without a session at the session requirement it depends on", async () => {
    const app = makeApp();
    const result = await sessionRequirement.resolve(
      new Request("http://localhost/api/admin/cache/invalidate", { method: "POST" }),
      app.ctx,
      [],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });

  it("rejects members and accepts admins", async () => {
    const app = makeApp();
    const kenji = await logIn(app, "kenji@saurus.example", "fern");
    const kenjiSession = await sessionRequirement.resolve(
      authedRequest("/x", kenji.cookie),
      app.ctx,
      [],
    );
    expect(kenjiSession.ok).toBe(true);
    const memberResult = await adminRequirement.resolve(
      authedRequest("/x", kenji.cookie),
      app.ctx,
      kenjiSession.ok ? [kenjiSession.value] : [],
    );
    expect(memberResult.ok).toBe(false);
    if (!memberResult.ok) {
      expect(memberResult.response.status).toBe(403);
    }
    const ada = await logIn(app, "ada@saurus.example", "amber");
    const adaSession = await sessionRequirement.resolve(
      authedRequest("/x", ada.cookie),
      app.ctx,
      [],
    );
    expect(adaSession.ok).toBe(true);
    const adminResult = await adminRequirement.resolve(
      authedRequest("/x", ada.cookie),
      app.ctx,
      adaSession.ok ? [adaSession.value] : [],
    );
    expect(adminResult.ok).toBe(true);
    if (adminResult.ok) {
      expect(adminResult.value.data.role).toBe("admin");
    }
  });
});
