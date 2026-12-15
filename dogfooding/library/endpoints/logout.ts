import { defineLogoutEndpoint } from "@kamski-js/auth";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";

export default defineLogoutEndpoint({
  csrfRequirement,
  sessionRequirement,
});
