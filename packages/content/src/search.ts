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

interface RankedResult<Entry> {
  readonly entry: Entry;
  readonly score: number;
  readonly matchedTerms: number;
  readonly phraseMatch: boolean;
}

function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

const normalizedFieldCache = new WeakMap<SearchableEntry, Map<string, string>>();

function normalizedFieldText(entry: SearchableEntry, field: string): string {
  let byField = normalizedFieldCache.get(entry);
  if (byField === undefined) {
    byField = new Map();
    normalizedFieldCache.set(entry, byField);
  }
  let text = byField.get(field);
  if (text === undefined) {
    text = normalizeText(fieldText(entry, field));
    byField.set(field, text);
  }
  return text;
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
  const single = terms.length === 1;
  const phrase = single ? "" : terms.join(" ");
  const results: RankedResult<Entry>[] = [];
  for (const entry of entries) {
    let score = 0;
    let phraseMatch = single;
    const matched = single ? null : new Set<string>();
    for (let index = 0; index < fields.length; index += 1) {
      const weight = fields.length - index;
      const text = normalizedFieldText(entry, fields[index] as string);
      if (!single && text.includes(phrase)) {
        phraseMatch = true;
      }
      for (const term of terms) {
        let at = text.indexOf(term);
        if (at !== -1) {
          matched?.add(term);
        }
        while (at !== -1) {
          score += weight;
          at = text.indexOf(term, at + term.length);
        }
      }
    }
    if (score > 0) {
      results.push({
        entry,
        matchedTerms: single ? 1 : (matched as Set<string>).size,
        phraseMatch,
        score,
      });
    }
  }
  return results
    .toSorted((a, b) => {
      if (a.matchedTerms !== b.matchedTerms) {
        return b.matchedTerms - a.matchedTerms;
      }
      if (a.phraseMatch !== b.phraseMatch) {
        return a.phraseMatch ? -1 : 1;
      }
      if (a.score !== b.score) {
        return b.score - a.score;
      }
      const byId = a.entry.id.localeCompare(b.entry.id);
      return byId === 0 ? String(a.entry.locale).localeCompare(String(b.entry.locale)) : byId;
    })
    .map(({ entry, score }) => ({ entry, score }));
}
