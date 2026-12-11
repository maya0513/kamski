export function escapeXml(text: string): string {
  let cleaned = "";
  for (const ch of text) {
    const code = Number(ch.codePointAt(0));
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      cleaned += ch;
    }
  }
  return cleaned
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
