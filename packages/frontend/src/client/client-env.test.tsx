// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import {
  ClientEnvContext,
  readClientEnvValues,
  resetClientEnvCache,
  useClientEnvValues,
} from "./client-env.ts";

function Probe(): ReturnType<typeof h> {
  return h("span", null, String(useClientEnvValues().APP_NAME));
}

afterEach(() => {
  resetClientEnvCache();
  document.head.innerHTML = "";
});

describe("readClientEnvValues", () => {
  it("reads the public env values embedded in the document", () => {
    document.head.innerHTML =
      '<script type="application/json" data-kamski-env>{"APP_NAME":"console"}</script>';
    expect(readClientEnvValues()).toEqual({ APP_NAME: "console" });
    document.head.innerHTML =
      '<script type="application/json" data-kamski-env>{"APP_NAME":"changed"}</script>';
    expect(readClientEnvValues()).toEqual({ APP_NAME: "console" });
  });

  it("returns no values without an embedded script or with invalid content", () => {
    expect(readClientEnvValues()).toEqual({});
    resetClientEnvCache();
    document.head.innerHTML = '<script type="application/json" data-kamski-env>not json</script>';
    expect(readClientEnvValues()).toEqual({});
    resetClientEnvCache();
    document.head.innerHTML = '<script type="application/json" data-kamski-env>[1]</script>';
    expect(readClientEnvValues()).toEqual({});
    resetClientEnvCache();
    document.head.innerHTML = '<script type="application/json" data-kamski-env></script>';
    expect(readClientEnvValues()).toEqual({});
  });
});

describe("useClientEnvValues", () => {
  it("prefers the values provided during rendering", () => {
    const html = renderToString(
      h(ClientEnvContext.Provider, { value: { APP_NAME: "ssr" } }, h(Probe, null)),
    );
    expect(html).toContain("ssr");
  });

  it("falls back to the document values without a provider", () => {
    document.head.innerHTML =
      '<script type="application/json" data-kamski-env>{"APP_NAME":"browser"}</script>';
    expect(renderToString(h(Probe, null))).toContain("browser");
  });
});
