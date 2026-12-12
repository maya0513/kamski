import type { APIRoute } from "astro";
import { createApiHandler } from "../../lib/api.ts";
import { ctx } from "../../lib/state.ts";

export const prerender = false;

const handleApi = createApiHandler(ctx);

export const ALL: APIRoute = ({ request }) => handleApi(request);
