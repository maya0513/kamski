import { h } from "preact";
import { renderPage } from "@kamski-js/frontend/internal";
import { createRuntimeHelpers } from "../../../test/runtime-helpers.ts";

export const { fakeEntry, noStatic, rendered } = createRuntimeHelpers({
  renderMain: (html) => renderPage(h("main", null, html)),
});
export type { RenderedPage } from "../../../test/runtime-helpers.ts";
