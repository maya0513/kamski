export interface PageMessages {
  defaultLocale: string;
  messages: Record<string, Record<string, string>>;
}

export const pageMessageKeys = ["loading", "loadFailed", "notFound", "retry"] as const;

export type PageMessageKey = (typeof pageMessageKeys)[number];

const STANDARD_TEXT: Record<PageMessageKey, string> = {
  loadFailed: "This page could not be loaded.",
  loading: "Loading\u2026",
  notFound: "Not found.",
  retry: "Retry",
};

export function pageMessageText(
  messages: PageMessages | undefined,
  locale: string,
  key: PageMessageKey,
): string {
  return (
    messages?.messages[locale]?.[key] ??
    (messages === undefined ? undefined : messages.messages[messages.defaultLocale]?.[key]) ??
    STANDARD_TEXT[key]
  );
}
