export const pageMessageKeys = ["loadFailed", "loading", "notFound", "retry"] as const;

export type PageMessageKey = (typeof pageMessageKeys)[number];

export interface PageMessages {
  defaultLocale: string;
  messages: Record<string, Partial<Record<PageMessageKey, string>>>;
}

export const standardPageMessages: Record<PageMessageKey, string> = {
  loadFailed: "This page could not be loaded.",
  loading: "Loading…",
  notFound: "Not found.",
  retry: "Retry",
};

export function pageMessageText(
  pageMessages: PageMessages | undefined,
  locale: string,
  key: PageMessageKey,
): string {
  return (
    pageMessages?.messages[locale]?.[key] ??
    (pageMessages === undefined
      ? undefined
      : pageMessages.messages[pageMessages.defaultLocale]?.[key]) ??
    standardPageMessages[key]
  );
}
