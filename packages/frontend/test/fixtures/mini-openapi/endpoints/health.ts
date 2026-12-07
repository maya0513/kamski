import { endpoint, v } from "@kamski-js/backend";

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/api/health",
  },
  () => ({ status: "ok" as const }),
);
