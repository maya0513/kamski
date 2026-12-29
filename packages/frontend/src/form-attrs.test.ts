// @vitest-environment happy-dom
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  createFormControls,
  type FormAttrs,
  type FormControls,
  type FormParamsOf,
  type FormValuesOf,
} from "./client/form.ts";

function bindTo(html: string, multipart = false): ReturnType<typeof vi.spyOn> {
  document.body.innerHTML = html;
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  warn.mockClear();
  createFormControls({ multipart, path: "/api/test" }).bind(form, {
    onError: vi.fn(),
    onSubmit: vi.fn(),
  });
  return warn;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("form attributes warning", () => {
  it("warns when the form carries no generated attributes", () => {
    const warn = bindTo('<form><input name="title"></form>');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      "kamski: the form does not carry the generated form attributes",
    );
    expect(String(warn.mock.calls[0]?.[0])).toContain("putting field values in the URL");
  });

  it("warns when only the method is present", () => {
    expect(bindTo('<form method="post"><input name="title"></form>')).toHaveBeenCalledTimes(1);
  });

  it("warns when the action is empty", () => {
    expect(
      bindTo('<form action="" method="post"><input name="title"></form>'),
    ).toHaveBeenCalledTimes(1);
  });

  it("warns when the method is get", () => {
    expect(
      bindTo('<form action="/api/test" method="get"><input name="title"></form>'),
    ).toHaveBeenCalledTimes(1);
  });

  it("warns when a multipart form lacks the multipart enctype", () => {
    expect(
      bindTo('<form action="/api/test" method="post"><input name="title"></form>', true),
    ).toHaveBeenCalledTimes(1);
    expect(
      bindTo(
        '<form action="/api/test" enctype="application/x-www-form-urlencoded" method="post"><input name="title"></form>',
        true,
      ),
    ).toHaveBeenCalledTimes(1);
  });

  it("does not warn when the generated attributes are spread", () => {
    expect(
      bindTo('<form action="/api/test" method="post"><input name="title"></form>'),
    ).not.toHaveBeenCalled();
    expect(
      bindTo('<form action="/api/test" method="POST"><input name="title"></form>'),
    ).not.toHaveBeenCalled();
    expect(
      bindTo(
        '<form action="/api/test" enctype="multipart/form-data" method="post"><input name="title"></form>',
        true,
      ),
    ).not.toHaveBeenCalled();
  });
});

describe("form attrs types", () => {
  interface FakeSchema<T, I = T> {
    readonly _output?: T;
    readonly _input?: I;
  }
  interface FakeEndpoint<S, O> {
    readonly __types?: { input: S; output: O };
  }

  it("types attrs as plain attributes without params and as a params function with them", () => {
    type Login = FakeEndpoint<
      { body: FakeSchema<{ email: string; password: string }> },
      { ok: boolean }
    >;
    type Rename = FakeEndpoint<
      {
        body: FakeSchema<{ title: string }>;
        params: FakeSchema<{ id: string }>;
      },
      { ok: boolean }
    >;
    type IsNever<T> = [T] extends [never] ? true : false;
    expectTypeOf<IsNever<FormParamsOf<Login>>>().toEqualTypeOf<true>();
    expectTypeOf<FormParamsOf<Rename>>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<IsNever<FormParamsOf<unknown>>>().toEqualTypeOf<true>();
    expectTypeOf<FormControls<FormValuesOf<Login>>["attrs"]>().toEqualTypeOf<FormAttrs>();
    expectTypeOf<
      FormControls<FormValuesOf<Rename>, never, FormParamsOf<Rename>>["attrs"]
    >().toEqualTypeOf<(params: { id: string }) => FormAttrs>();
  });
});
