export interface DevErrorInfo {
  title: string;
  message: string;
  stack?: string | undefined;
  pathname?: string | undefined;
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function devErrorHtml(info: DevErrorInfo): string {
  const stack =
    info.stack === undefined || info.stack === info.message
      ? ""
      : `<h2>Stack</h2><pre>${escapeHtml(info.stack)}</pre>`;
  const pathname =
    info.pathname === undefined ? "" : `<p>Request: <code>${escapeHtml(info.pathname)}</code></p>`;
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(info.title)} - kamski dev</title>`,
    "<style>body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.5;color:#1a1a1a;background:#fff}main{max-width:60rem;margin:auto}h1{font-size:1.5rem}pre{overflow:auto;background:#f4f4f4;padding:1rem;border:1px solid #ddd;white-space:pre-wrap;word-break:break-word}.message{font-size:1.125rem}</style>",
    "</head><body><main>",
    `<h1>${escapeHtml(info.title)}</h1>`,
    `<p class="message">${escapeHtml(info.message)}</p>`,
    pathname,
    stack,
    "<p>Fix the error and save. This page reloads when the dev build succeeds.</p>",
    '<script>new EventSource("/__kamski/reload").addEventListener("message", () => { location.reload(); });</script>',
    "</main></body></html>",
    "",
  ].join("\n");
}

export function wantsHtml(accept: string | null | undefined): boolean {
  return (
    accept === undefined ||
    accept === null ||
    accept.includes("text/html") ||
    accept.includes("*/*")
  );
}

export function devErrorResponse(info: DevErrorInfo, accept: string | null | undefined): Response {
  if (!wantsHtml(accept)) {
    return new Response(`${info.title}: ${info.message}`, {
      headers: {
        "cache-control": "private, no-store",
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
      status: 500,
    });
  }
  return new Response(devErrorHtml(info), {
    headers: {
      "cache-control": "private, no-store",
      "content-type": "text/html; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
    },
    status: 500,
  });
}

export function devErrorInfo(title: string, error: unknown, pathname?: string): DevErrorInfo {
  if (error instanceof Error) {
    return { message: error.message, pathname, stack: error.stack, title };
  }
  return { message: String(error), pathname, title };
}
