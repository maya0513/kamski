import { createDispatcher, defineRoute } from "@kamski-js/backend";
import { createDispatchHelpers } from "../../../test/dispatch-helpers.ts";

export const { caller, entryOf, entryWith } = createDispatchHelpers({
  createDispatcher,
  defineRoute,
});
export { okHandler } from "../../../test/dispatch-helpers.ts";
