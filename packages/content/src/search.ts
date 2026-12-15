export interface SearchResult<Entry> {
  readonly entry: Entry;
  readonly score: number;
}

interface SearchableEntry {
  readonly id: string;
  readonly locale?: string;
  readonly data: Record<string, unknown>;
  readonly body?: string;
}

function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

function fieldText(entry: SearchableEntry, field: string): string {
  if (field === "body") {
    return entry.body ?? "";
  }
  const value = entry.data[field];
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string").join(" ");
  }
  return "";
}

export function searchEntries<Entry extends SearchableEntry>(
  entries: readonly Entry[],
  query: string,
  fields: readonly string[],
): SearchResult<Entry>[] {
  const terms = normalizeText(query)
    .split(/\s+/u)
    .filter((term) => term !== "");
  if (terms.length === 0 || fields.length === 0) {
    return [];
  }
  const results: SearchResult<Entry>[] = [];
  for (const entry of entries) {
    let score = 0;
    for (const [index, field] of fields.entries()) {
      const weight = fields.length - index;
      const text = normalizeText(fieldText(entry, field));
      for (const term of terms) {
        let at = text.indexOf(term);
        while (at !== -1) {
          score += weight;
          at = text.indexOf(term, at + term.length);
        }
      }
    }
    if (score > 0) {
      results.push({ entry, score });
    }
  }
  return results.toSorted((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    const byId = a.entry.id.localeCompare(b.entry.id);
    return byId === 0
      ? String(a.entry.locale).localeCompare(String(b.entry.locale))
      : byId;
  });
}
