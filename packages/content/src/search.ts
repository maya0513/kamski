export interface SearchableEntry {
  readonly id: string;
  readonly locale?: string;
  readonly data: Record<string, unknown>;
  readonly body?: string;
}

export interface SearchResult<E extends SearchableEntry> {
  readonly entry: E;
  readonly score: number;
}

interface Ranked<E extends SearchableEntry> extends SearchResult<E> {
  readonly matched: number;
  readonly phrase: boolean;
}

function normalizeSearchText(value: string): string {
  // Compatibility normalization makes composed and decomposed accents,
  // Fullwidth and halfwidth forms, and halfwidth kana compare equal, so a
  // Query typed in one form still finds text stored in the other.
  return value.normalize("NFKC").toLowerCase();
}

function fieldText(entry: SearchableEntry, field: string): string {
  const value = field === "body" ? entry.body : entry.data[field];
  if (typeof value === "string") {
    return normalizeSearchText(value);
  }
  if (Array.isArray(value)) {
    return normalizeSearchText(
      value.filter((item): item is string => typeof item === "string").join(" "),
    );
  }
  return "";
}

function occurrences(text: string, term: string): number {
  let count = 0;
  let index = text.indexOf(term);
  while (index !== -1) {
    count += 1;
    index = text.indexOf(term, index + term.length);
  }
  return count;
}

function compareRanked<E extends SearchableEntry>(left: Ranked<E>, right: Ranked<E>): number {
  if (left.matched !== right.matched) {
    return right.matched - left.matched;
  }
  if (left.phrase !== right.phrase) {
    return left.phrase ? -1 : 1;
  }
  if (left.score !== right.score) {
    return right.score - left.score;
  }
  if (left.entry.id !== right.entry.id) {
    return left.entry.id < right.entry.id ? -1 : 1;
  }
  const leftLocale = left.entry.locale;
  const rightLocale = right.entry.locale;
  if ((leftLocale === undefined) !== (rightLocale === undefined)) {
    return leftLocale === undefined ? 1 : -1;
  }
  return String(leftLocale).localeCompare(String(rightLocale));
}

export function searchEntries<E extends SearchableEntry>(
  entries: readonly E[],
  query: string,
  fields: readonly string[],
): SearchResult<E>[] {
  const terms = normalizeSearchText(query)
    .split(/\s+/u)
    .filter((term) => term !== "");
  if (terms.length === 0 || fields.length === 0) {
    return [];
  }
  const uniqueTerms = [...new Set(terms)];
  const phrase = terms.join(" ");
  const ranked: Ranked<E>[] = [];
  for (const entry of entries) {
    const texts = fields.map((field) => fieldText(entry, field));
    let score = 0;
    let matched = 0;
    for (const term of uniqueTerms) {
      let termScore = 0;
      for (const [index, text] of texts.entries()) {
        termScore += occurrences(text, term) * (fields.length - index);
      }
      if (termScore > 0) {
        matched += 1;
        score += termScore;
      }
    }
    if (matched > 0) {
      ranked.push({
        entry,
        matched,
        phrase: texts.some((text) => text.includes(phrase)),
        score,
      });
    }
  }
  return ranked.toSorted(compareRanked).map(({ entry, score }) => ({ entry, score }));
}
