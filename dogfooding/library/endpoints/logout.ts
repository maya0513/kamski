import { defineLogoutEndpoint } from "@kamski-js/backend";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";

export default defineLogoutEndpoint({
  csrfRequirement,
  sessionRequirement,
});
