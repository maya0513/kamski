import { describe, expect, it } from "vite-plus/test";
import { assertClientModule } from "./build/client-module-check.ts";
import { cloudflareWorkerDeclaration } from "./build/cloudflare-sources.ts";
import { envModuleSource } from "./build/env-module.ts";

const envKeys = ["APP_NAME", "APP_SECRET"];
const clientEnvKeys = ["APP_NAME"];

async function check(code: string): Promise<void> {
  return assertClientModule({ clientEnvKeys, code, envKeys, id: "islands/probe.tsx" });
}

describe("client env boundary", () => {
  it("allows reading a public env var through the generated accessor", async () => {
    await expect(
      check(
        'import { clientEnv, useClientEnv } from "#kamski/env";\nconst a = clientEnv.APP_NAME;\nconst b = useClientEnv().APP_NAME;\nconst { APP_NAME } = clientEnv;',
      ),
    ).resolves.toBeUndefined();
    await expect(
      check('import * as env from "#kamski/env";\nconst a = env.clientEnv.APP_NAME;'),
    ).resolves.toBeUndefined();
    await expect(
      check(
        'import * as env from "#kamski/env";\nconst a = env.other.APP_SECRET;\nconst b = env.clientEnv["APP_NAME"];\nconst c = other.APP_SECRET;',
      ),
    ).resolves.toBeUndefined();
    await expect(
      check('import { clientEnv } from "./env.ts";\nconst secret = clientEnv.APP_SECRET;'),
    ).resolves.toBeUndefined();
    await expect(
      check(
        'import { other } from "#kamski/env";\nconst a = other().APP_SECRET;\nconst b = other.clientEnv.APP_SECRET;',
      ),
    ).resolves.toBeUndefined();
    await expect(
      check('import { clientEnv } from "#kamski/env";\nfor (const { APP_SECRET } in {}) {}'),
    ).resolves.toBeUndefined();
  });

  it("allows renamed, default, and string-keyed accessor reads of public vars", async () => {
    await expect(
      check(
        'import fallback, { clientEnv as env, other, useClientEnv as useEnv } from "#kamski/env";\nconst a = env.APP_NAME;\nconst b = useEnv().APP_NAME;\nconst { ["APP_NAME"]: c, "APP_NAME": d, APP_NAME: e } = env;\nconst f = fallback;\nconst g = other;\nimport { "useClientEnv" as useEnv2 } from "#kamski/env";\nconst h = useEnv2().APP_NAME;',
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({
        code: 'import { clientEnv } from "#kamski/env";\nconst secret = clientEnv.APP_SECRET;',
        id: "islands/probe.tsx",
      }),
    ).resolves.toBeUndefined();
  });

  it("rejects reading a non-public env var from browser code", async () => {
    await expect(
      check('import { clientEnv } from "#kamski/env";\nconst secret = clientEnv.APP_SECRET;'),
    ).rejects.toThrow('non-public env var "APP_SECRET"');
    await expect(
      check('import { useClientEnv } from "#kamski/env";\nconst { APP_SECRET } = useClientEnv();'),
    ).rejects.toThrow('non-public env var "APP_SECRET"');
    await expect(
      check('import * as env from "#kamski/env";\nconst secret = env.clientEnv.APP_SECRET;'),
    ).rejects.toThrow('non-public env var "APP_SECRET"');
    await expect(
      check(
        'import { useClientEnv } from "#kamski/env";\nconst { ["APP_SECRET"]: secret } = useClientEnv();',
      ),
    ).rejects.toThrow('non-public env var "APP_SECRET"');
  });

  it("rejects undeclared and computed env keys", async () => {
    await expect(
      check('import { clientEnv } from "#kamski/env";\nconst value = clientEnv.MISSING;'),
    ).rejects.toThrow('undeclared env var "MISSING"');
    await expect(
      check(
        'import { clientEnv } from "#kamski/env";\nconst key = "APP_NAME";\nconst value = clientEnv[key];',
      ),
    ).rejects.toThrow("literal keys");
    await expect(
      check('import { clientEnv } from "#kamski/env";\nconst { ...rest } = clientEnv;'),
    ).rejects.toThrow("literal keys");
    await expect(
      check(
        'import { clientEnv } from "#kamski/env";\nconst key = "APP_NAME";\nconst { [key]: value } = clientEnv;',
      ),
    ).rejects.toThrow("literal keys");
  });
});

describe("generated env module", () => {
  it("types the accessor from the server declaration without importing it at runtime", () => {
    const source = envModuleSource("kamski.server.ts");
    expect(source).toContain('import type serverDeclaration from "../kamski.server.ts"');
    expect(source).toContain("export function useClientEnv(): ClientEnv");
    expect(source).toContain("export const clientEnv: ClientEnv");
    expect(envModuleSource(null)).toContain("Record<never, never>");
  });
});

describe("declared bindings in the worker declaration", () => {
  it("merges defineServer bindings into the generated wrangler lists", () => {
    const declaration = cloudflareWorkerDeclaration({
      declaredBindings: [
        { kind: "d1", name: "DB" },
        { kind: "kv", name: "PAGE_CACHE" },
        { kind: "r2", name: "PHOTOS" },
        { kind: "queue", name: "EVENTS" },
      ],
      name: "console",
    });
    expect(declaration.d1Bindings).toEqual(["DB"]);
    expect(declaration.kvBindings).toEqual(["PAGE_CACHE"]);
    expect(declaration.r2Bindings).toEqual(["PHOTOS"]);
    expect(declaration.queueBindings).toEqual(["EVENTS"]);
  });

  it("rejects a binding declared in both defineServer and the config", () => {
    expect(() =>
      cloudflareWorkerDeclaration({
        declaredBindings: [{ kind: "d1", name: "DB" }],
        kvBindings: ["DB"],
        name: "console",
      }),
    ).toThrow('binding "DB" is declared in both defineServer bindings');
  });

  it("rejects an unknown declared binding kind", () => {
    expect(() =>
      cloudflareWorkerDeclaration({
        declaredBindings: [{ kind: "vectorize", name: "INDEX" }],
        name: "console",
      }),
    ).toThrow('unknown kind "vectorize"');
  });
});
