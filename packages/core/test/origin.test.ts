import { describe, expect, it } from "vite-plus/test";
import { originAllowed } from "../src/origin.ts";

describe("originAllowed", () => {
  it("allows a missing origin and a matching origin host", () => {
    expect(originAllowed(new Request("http://localhost/"))).toBe(true);
    expect(
      originAllowed(new Request("http://localhost/", { headers: { origin: "http://localhost" } })),
    ).toBe(true);
    expect(
      originAllowed(
        new Request("http://internal/", {
          headers: { host: "example.com", origin: "http://EXAMPLE.COM" },
        }),
      ),
    ).toBe(true);
  });

  it("rejects cross-origin and unparsable origins", () => {
    expect(
      originAllowed(
        new Request("http://localhost/", { headers: { origin: "https://evil.example" } }),
      ),
    ).toBe(false);
    expect(originAllowed(new Request("http://localhost/", { headers: { origin: "null" } }))).toBe(
      false,
    );
    expect(
      originAllowed({
        headers: new Headers({ origin: "http://example.com" }),
        url: "not a url",
      } as Request),
    ).toBe(false);
  });
});
