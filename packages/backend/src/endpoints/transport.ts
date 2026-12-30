import type { Endpoint } from "./endpoint.ts";
import type { EndpointTransport } from "./endpoint-options.ts";
import { isStateChangingMethod, transportOf } from "./transport-declaration.ts";
import { mediaEssence } from "./body.ts";
import { json } from "./json.ts";

export const FETCH_TRANSPORT_HEADER = "x-kamski-transport";

export function requestTransport(request: Request): EndpointTransport {
  if (request.headers.get(FETCH_TRANSPORT_HEADER) === "fetch") {
    return "fetch";
  }
  const mode = request.headers.get("sec-fetch-mode");
  const dest = request.headers.get("sec-fetch-dest");
  if (mode === "navigate" || dest === "document" || dest === "iframe" || dest === "frame") {
    return "form";
  }
  const essence = mediaEssence(request.headers.get("content-type"));
  if (
    mode === null &&
    (essence === "application/x-www-form-urlencoded" || essence === "multipart/form-data") &&
    (request.headers.get("accept") ?? "").includes("text/html")
  ) {
    return "form";
  }
  return "fetch";
}

export function isFormNavigation(endpoint: Endpoint, request: Request): boolean {
  return (
    isStateChangingMethod(endpoint.method) &&
    transportOf(endpoint).includes("form") &&
    requestTransport(request) === "form"
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function htmlErrorResponse(
  status: number,
  message: string,
  issues: string[] = [],
): Response {
  const items =
    issues.length === 0
      ? ""
      : `<ul>${issues.map((issue) => `<li>${escapeHtml(issue)}</li>`).join("")}</ul>`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${status}</title></head><body><main><h1>${status}</h1><p>${escapeHtml(message)}</p>${items}</main></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" }, status },
  );
}

export function transportRefusal(
  endpoint: Endpoint,
  request: Request,
): { formNavigation: boolean; response: Response | null } {
  if (!isStateChangingMethod(endpoint.method)) {
    return { formNavigation: false, response: null };
  }
  const transport = requestTransport(request);
  const declared = transportOf(endpoint);
  if (declared.includes(transport)) {
    return { formNavigation: transport === "form", response: null };
  }
  if (transport === "form") {
    return {
      formNavigation: false,
      response: htmlErrorResponse(
        403,
        "This action requires JavaScript: the endpoint does not accept a native form submission.",
      ),
    };
  }
  return {
    formNavigation: false,
    response: json(403, {
      error: "transport_not_accepted",
      issues: [
        {
          code: "transport_not_accepted",
          message: `endpoint ${endpoint.method} ${endpoint.path} does not accept the fetch transport: submit it as a native form`,
          params: { transport: "fetch" },
          path: [],
        },
      ],
    }),
  };
}

function copyHeaders(from: Response, to: Headers): void {
  for (const [name, value] of from.headers) {
    if (name === "content-type" || name === "content-length" || name === "set-cookie") {
      continue;
    }
    to.set(name, value);
  }
  for (const cookie of from.headers.getSetCookie()) {
    to.append("set-cookie", cookie);
  }
}

function redirectTarget(endpoint: Endpoint, params: Record<string, string | string[]>): string {
  const declared = endpoint.formResponse as { redirect: string };
  return declared.redirect.replaceAll(/\[(?<name>[^\]]*)\]/gu, (_match, name: string) => {
    const value = params[name] as string | string[];
    const text = Array.isArray(value) ? value.join("/") : value;
    return text
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
  });
}

async function errorIssues(response: Response): Promise<string[]> {
  try {
    const body = (await response.clone().json()) as {
      error?: unknown;
      issues?: { message?: unknown }[];
    };
    if (Array.isArray(body.issues)) {
      return body.issues
        .map((issue) => (typeof issue.message === "string" ? issue.message : ""))
        .filter((message) => message !== "");
    }
    return typeof body.error === "string" ? [body.error] : [];
  } catch {
    return [];
  }
}

export async function formDocumentResponse(
  endpoint: Endpoint,
  params: Record<string, string | string[]>,
  response: Response,
): Promise<Response> {
  const contentType = mediaEssence(response.headers.get("content-type"));
  if (contentType === "text/html" || response.headers.has("location")) {
    return response;
  }
  const headers = new Headers();
  copyHeaders(response, headers);
  if (response.status === endpoint.status) {
    const declared = endpoint.formResponse as { page: string } | { redirect: string };
    if ("redirect" in declared) {
      headers.set("location", redirectTarget(endpoint, params));
      return new Response(null, { headers, status: 303 });
    }
    headers.set("content-type", "text/html; charset=utf-8");
    return new Response(declared.page, { headers, status: 200 });
  }
  const issues = await errorIssues(response);
  const html = htmlErrorResponse(response.status, "The submission was not accepted.", issues);
  for (const [name, value] of headers) {
    if (name !== "set-cookie") {
      html.headers.set(name, value);
    }
  }
  for (const cookie of headers.getSetCookie()) {
    html.headers.append("set-cookie", cookie);
  }
  return html;
}
