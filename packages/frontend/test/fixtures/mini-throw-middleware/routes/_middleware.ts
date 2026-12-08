import type { Middleware } from "@kamski-js/frontend";

const middleware: Middleware = async () => {
  throw new Error("mini-throw-middleware boom");
};

export default middleware;
