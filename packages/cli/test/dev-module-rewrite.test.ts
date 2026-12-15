import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { rewriteDevModuleImports } from "../src/dev/dev-module-rewrite.ts";

describe("rewriteDevModuleImports", () => {
  let root = "";
  let outside = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "kamski-dev-rewrite-"));
    const files = [
      "routes/login.tsx",
      "routes/app/items/[id].tsx",
      "components/PageStates.tsx",
      "lib/api.ts",
      "islands/Frame.tsx",
      ".kamski/i18n.ts",
      "node_modules/pkg/index.js",
      "assets/logo.svg",
      "my file.ts",
    ];
    outside = join(dirname(root), `outside-${Date.now()}.ts`);
    await writeFile(outside, "export {};\n");
    await Promise.all(
      files.map(async (file) => {
        await mkdir(dirname(join(root, file)), { recursive: true });
        await writeFile(join(root, file), "export {};\n");
      }),
    );
  });

  function rewrite(code: string): string {
    return rewriteDevModuleImports({ code, islandsDir: "islands", root });
  }

  it("rewrites root-relative client module imports to /@fs paths", () => {
    expect(rewrite('import * as mod from "/routes/login.tsx";')).toBe(
      `import * as mod from "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/routes/login.tsx";`,
    );
    expect(rewrite('import { apiClient } from "/lib/api.ts";')).toBe(
      `import { apiClient } from "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/lib/api.ts";`,
    );
    expect(rewrite('const mod = await import("/routes/app/items/[id].tsx");')).toBe(
      `const mod = await import("/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/routes/app/items/[id].tsx");`,
    );
    expect(rewrite('import "/components/PageStates.tsx?import";')).toBe(
      `import "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/components/PageStates.tsx?import";`,
    );
    expect(rewrite('export default "/assets/logo.svg";')).toBe(
      `export default "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/assets/logo.svg";`,
    );
    expect(rewrite('import value from "/my%20file.ts";')).toBe(
      `import value from "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/my file.ts";`,
    );
  });

  it("rewrites absolute filesystem imports under the root", () => {
    expect(rewrite(`import * as mod from "${root}/routes/login.tsx";`)).toBe(
      `import * as mod from "/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/routes/login.tsx";`,
    );
  });

  it("leaves delegated, missing, and non-module specifiers alone", () => {
    const code = [
      'import def from "/islands/Frame.tsx";',
      'import { t } from "/.kamski/i18n.ts";',
      'import pkg from "/node_modules/pkg/index.js";',
      'import client from "/@vite/client";',
      'import missing from "/routes/missing.tsx";',
      'import outside from "/etc/hosts.ts";',
      'import bare from "preact";',
      'import relative from "./helper.ts";',
      'const route = "/assets/pages/login.js";',
      'import broken from "/routes/%E0%A4%A.ts";',
      `import outsideFile from "${outside}";`,
    ].join("\n");
    expect(rewrite(code)).toBe(code);
  });
});
