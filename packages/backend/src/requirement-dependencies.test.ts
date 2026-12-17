import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { defineEndpoint, defineRequirement, type Requirement } from "./index.ts";
import { v } from "@kamski-js/validation";
import { okHandler } from "./dispatch.test-helpers.ts";

const output = v.object({ ok: v.boolean() });

describe("requirement dependency values", () => {
  it("rejects a dependency list given without a resolver", () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 }));
    expect(() => defineRequirement("broken", [base] as never)).toThrow(
      'requirement "broken" declares dependencies but no resolver: pass the resolver as the third argument',
    );
  });

  it("hands the declared dependencies' values to the resolver, in declaration order", async () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 7 })),
      other = defineRequirement<string, unknown>("other", () => ({ ok: true, value: "x" })),
      dependent = defineRequirement(
        "dependent",
        [other, base],
        (_request, _ctx, [word, count]) => ({
          ok: true,
          value: `${word}${count}`,
        }),
      ),
      request = new Request("http://localhost/");
    expect(dependent.dependsOn).toEqual([other, base]);
    expect(await dependent.resolve(request, null, ["x", 7])).toEqual({
      ok: true,
      value: "x7",
    });
  });
});

describe("requirement options dependencies", () => {
  it("declares dependencies through the options form", async () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 7 })),
      dependent = defineRequirement(
        "dependent",
        (_request, _ctx, [count]) => ({ ok: true as const, value: count + 1 }),
        { deps: [base], openapi: { description: "Dependent." } },
      );
    expect(dependent.dependsOn).toEqual([base]);
    expect(dependent.openapi).toEqual({ description: "Dependent." });
    expect(await dependent.resolve(new Request("http://localhost/"), null, [7])).toEqual({
      ok: true,
      value: 8,
    });
  });
});

describe("requirement typing", () => {
  it("infers the dependency values in the dependent form, with no explicit type arguments", () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 })),
      dependent = defineRequirement("dependent", [base], (_request, _ctx, [value]) => {
        expectTypeOf(value).toEqualTypeOf<number>();
        return { ok: true, value };
      });
    expectTypeOf(dependent).toEqualTypeOf<Requirement<number, unknown>>();
  });

  it("makes explicit type arguments on the dependent form a compile error", () => {
    const b = defineRequirement<number, unknown>("b", () => ({ ok: true, value: 1 }));
    // @ts-expect-error: the dependent form is inference-only
    const d = defineRequirement<number, unknown>("d", [b], (_r, _c, [n]) => ({
      ok: true,
      value: n,
    }));
    expect(d.name).toBe("d");
  });
});

describe("requirement dependencies in endpoint declarations", () => {
  const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 })),
    dependent = defineRequirement("dependent", [base], (_request, _ctx, [value]) => ({
      ok: true,
      value,
    }));

  it("accepts a chain whose dependencies are listed before their dependents", () => {
    const top = defineRequirement("top", [dependent], (_request, _ctx, [value]) => ({
      ok: true,
      value,
    }));
    expect(() =>
      defineEndpoint(
        { auth: { requires: [base, dependent, top] }, method: "GET", output, path: "/chain" },
        okHandler,
      ),
    ).not.toThrow();
  });

  it("rejects a dependency that is not listed", () => {
    expect(() =>
      defineEndpoint(
        { auth: { requires: [dependent] }, method: "GET", output, path: "/missing" },
        okHandler,
      ),
    ).toThrow(
      'endpoint GET /missing requires "dependent", which depends on "base", but "base" is not listed in auth.requires',
    );
  });

  it("rejects a dependency that is listed after its dependent", () => {
    expect(() =>
      defineEndpoint(
        { auth: { requires: [dependent, base] }, method: "GET", output, path: "/order" },
        okHandler,
      ),
    ).toThrow('endpoint GET /order requires "dependent", which depends on "base"');
    expect(() =>
      defineEndpoint(
        { auth: { requires: [dependent, base] }, method: "GET", output, path: "/order" },
        okHandler,
      ),
    ).toThrow("does not appear before it in auth.requires");
  });

  it("rejects a requirement that depends on itself", () => {
    const inner = defineRequirement<number, unknown>("selfish", () => ({ ok: true, value: 0 }));
    const selfish = { ...inner, dependsOn: [inner] };
    expect(() =>
      defineEndpoint(
        { auth: { requires: [selfish] }, method: "GET", output, path: "/self" },
        okHandler,
      ),
    ).toThrow("is not listed in auth.requires");
  });

  it("rejects the same requirement listed twice", () => {
    expect(() =>
      defineEndpoint(
        { auth: { requires: [base, base] }, method: "GET", output, path: "/twice" },
        okHandler,
      ),
    ).toThrow('endpoint GET /twice lists the requirement "base" more than once in auth.requires');
  });

  it("reports the duplicate when a dependent sits between the two listings", () => {
    expect(() =>
      defineEndpoint(
        { auth: { requires: [base, dependent, base] }, method: "GET", output, path: "/sandwich" },
        okHandler,
      ),
    ).toThrow(
      'endpoint GET /sandwich lists the requirement "base" more than once in auth.requires',
    );
  });

  it("rejects two requirements that share a name", () => {
    const namesake = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 2 }));
    expect(() =>
      defineEndpoint(
        { auth: { requires: [base, namesake] }, method: "GET", output, path: "/names" },
        okHandler,
      ),
    ).toThrow('endpoint GET /names lists the requirement "base" more than once in auth.requires');
  });
});
