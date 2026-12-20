import { describe, expect, it } from "vite-plus/test";
import { refreshFallbackPlugin } from "./dev/dev-refresh.ts";

type Transform = (
  code: string,
  id: string,
  options?: boolean | { ssr?: boolean },
) => { code: string; map: null } | null;

function transform(code: string, id = "/app/islands/Plain.ts", options: { ssr?: boolean } = {}) {
  const plugin = refreshFallbackPlugin();
  return (plugin.transform as Transform)(code, id, options);
}

describe("refresh fallback plugin", () => {
  it("registers component functions in modules without JSX", () => {
    const result = transform(
      [
        "export function Plain() { return null; }",
        "export const Arrow = () => null;",
        "const Wrapped = memo(() => null);",
        "const Named = function Named() { return null; };",
        "export { Wrapped, Named };",
      ].join("\n"),
    );
    expect(result?.code).toContain('$RefreshReg$(Plain, "Plain");');
    expect(result?.code).toContain('$RefreshReg$(Arrow, "Arrow");');
    expect(result?.code).toContain('$RefreshReg$(Wrapped, "Wrapped");');
    expect(result?.code).toContain('$RefreshReg$(Named, "Named");');
    expect(result?.map).toBeNull();
  });

  it("registers a default-exported component by name", () => {
    expect(transform("function Plain() { return null; }\nexport default Plain;\n")?.code).toContain(
      '$RefreshReg$(Plain, "Plain");',
    );
    expect(transform("export default function Plain() { return null; }\n")?.code).toContain(
      '$RefreshReg$(Plain, "Plain");',
    );
  });

  it("registers each component once", () => {
    const result = transform("export function Plain() { return null; }\nexport default Plain;\n");
    expect(result?.code.match(/\$RefreshReg\$\(Plain/gu)).toHaveLength(1);
  });

  it("leaves modules the JSX refresh transform already registered alone", () => {
    expect(transform('$RefreshReg$(_c, "Plain");\n')).toBeNull();
    expect(transform("var _s = $RefreshSig$();\n")).toBeNull();
  });

  it("leaves modules without components alone", () => {
    expect(transform("export function useCounter() { return 0; }\n")).toBeNull();
    expect(transform("export const value = 1;\n")).toBeNull();
    expect(transform("export const { Plain } = source;\n")).toBeNull();
    expect(transform("let Plain;\n")).toBeNull();
    expect(transform("export { Plain };\n")).toBeNull();
    expect(transform("export default () => null;\n")).toBeNull();
    expect(transform("export default plain;\n")).toBeNull();
    expect(transform("export default function () { return null; }\n")).toBeNull();
    expect(transform("export function plain() { return null; }\n")).toBeNull();
  });

  it("leaves unparsable modules to the normal transform error", () => {
    expect(transform("export function Plain( {\n")).toBeNull();
  });

  it("only applies to browser script modules in dev", () => {
    const code = "export function Plain() { return null; }\n";
    expect(transform(code, "/app/islands/Plain.ts", { ssr: true })).toBeNull();
    expect(transform(code, "/app/islands/Plain.css")).toBeNull();
    expect(transform(code, "/app/node_modules/pkg/Plain.ts")).toBeNull();
    expect(transform(code, "/app/islands/Plain.ts?worker")).toBeNull();
    expect(refreshFallbackPlugin().apply).toBe("serve");
    expect(refreshFallbackPlugin().name).toBe("kamski-refresh-fallback");
  });
});
