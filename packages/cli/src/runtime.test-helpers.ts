import { h } from "preact";
import { renderPage } from "@kamski-js/frontend/internal";
import {
  createRuntimeHelpers,
  type RuntimeHelpers,
} from "../../../scripts/test-helpers/runtime-helpers.ts";

const helpers = createRuntimeHelpers({
  renderMain: (html) => renderPage(h("main", null, html)),
});

export const fakeEntry: RuntimeHelpers["fakeEntry"] = helpers.fakeEntry;
export const noStatic: RuntimeHelpers["noStatic"] = helpers.noStatic;
export const rendered: RuntimeHelpers["rendered"] = helpers.rendered;
export type { RenderedPage } from "../../../scripts/test-helpers/runtime-helpers.ts";
