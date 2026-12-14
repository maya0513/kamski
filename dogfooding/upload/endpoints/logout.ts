import { defineLogoutEndpoint } from "@kamski-js/backend";
import { csrfRequirement, sessionRequirement } from "../auth.server.ts";

export default defineLogoutEndpoint({
  csrfRequirement,
  sessionRequirement,
});
