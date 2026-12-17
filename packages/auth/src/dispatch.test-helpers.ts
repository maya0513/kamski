import { createDispatcher, defineRoute } from "@kamski-js/backend";
import { createDispatchHelpers } from "../../../tools/test-helpers/dispatch-helpers.ts";

export const { caller, entryOf, entryWith } = createDispatchHelpers({
  createDispatcher,
  defineRoute,
});
export { okHandler } from "../../../tools/test-helpers/dispatch-helpers.ts";
