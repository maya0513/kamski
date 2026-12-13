import { defineMiddleware } from "@kamski-js/frontend";

export default defineMiddleware(async () => {
  throw new Error("mini-throw-middleware boom");
});
