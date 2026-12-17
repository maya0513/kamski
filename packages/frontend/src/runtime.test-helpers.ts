import { h } from "preact";
import { renderPage } from "./render/render.ts";
import { createRuntimeHelpers } from "../../../scripts/test-helpers/runtime-helpers.ts";

export const { fakeEntry, noStatic, rendered } = createRuntimeHelpers({
  renderMain: (html) => renderPage(h("main", null, html)),
});
export type { RenderedPage } from "../../../scripts/test-helpers/runtime-helpers.ts";
