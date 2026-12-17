import { h } from "preact";
import { renderPage } from "./render/render.ts";
import { createRuntimeHelpers } from "../../../tools/test-helpers/runtime-helpers.ts";

export const { fakeEntry, noStatic, rendered } = createRuntimeHelpers({
  renderMain: (html) => renderPage(h("main", null, html)),
});
export type { RenderedPage } from "../../../tools/test-helpers/runtime-helpers.ts";
