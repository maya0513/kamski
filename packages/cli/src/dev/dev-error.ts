function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export interface DevErrorInfo {
  message: string;
  pathname?: string | undefined;
  stack?: string | undefined;
  title: string;
}

export function devErrorInfo(title: string, error: unknown, pathname?: string): DevErrorInfo {
  if (error instanceof Error) {
    return { message: error.message, pathname, stack: error.stack, title };
  }
  return { message: String(error), pathname, title };
}

export function devErrorHtml(info: DevErrorInfo): string {
  const stack =
    info.stack === undefined || info.stack === info.message
      ? ""
      : `<h2>Stack</h2><pre>${escapeText(info.stack)}</pre>`;
  const request =
    info.pathname === undefined ? "" : `<p>Request: <code>${escapeText(info.pathname)}</code></p>`;
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    `<title>${escapeText(info.title)}</title></head><body>`,
    `<h1>${escapeText(info.title)}</h1>`,
    `<pre>${escapeText(info.message)}</pre>`,
    request,
    stack,
    "<script>new EventSource('/__kamski/reload').onmessage=()=>location.reload()</script>",
    "</body></html>",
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

export function devErrorResponse(info: DevErrorInfo, accept?: string | null): Response {
  if (!wantsHtml(accept)) {
    return new Response(`${info.title}: ${info.message}`, {
      headers: { "content-type": "text/plain; charset=utf-8" },
      status: 500,
    });
  }
  return new Response(devErrorHtml(info), {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: 500,
  });
}
