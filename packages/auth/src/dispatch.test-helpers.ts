import { createDispatcher, defineRoute } from "@kamski-js/backend";
import { createDispatchHelpers } from "../../../scripts/test-helpers/dispatch-helpers.ts";

export const { caller, entryOf, entryWith } = createDispatchHelpers({
  createDispatcher,
  defineRoute,
});
export { okHandler } from "../../../scripts/test-helpers/dispatch-helpers.ts";
