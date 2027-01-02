import { describe, expect, it } from "vitest";
import { getEntry } from "#kamski/content";

describe("declared markdown directives", () => {
  it("renders the callout container and the divider leaf in an article", () => {
    const entry = getEntry("articles", "first-frost-on-the-meadow", "en");
    expect(entry?.html).toContain('class="callout callout-field-note"');
    expect(entry?.html).toContain("<strong>Field note</strong>");
    expect(entry?.html).toContain('class="divider" data-level="3"');
    expect(entry?.html).toContain(">Field notes</p>");
    expect(entry?.html).not.toContain("::divider");
    expect(entry?.html).not.toContain(":::callout");
  });

  it("renders the divider with its declared defaults in Japanese", () => {
    const entry = getEntry("articles", "first-frost-on-the-meadow", "ja");
    expect(entry?.html).toContain('class="divider" data-level="3"');
    expect(entry?.html).toContain(">観察メモ</p>");
  });
});
