const ALLOWED_TAGS = new Set(
  "a abbr audio b blockquote br caption cite code col colgroup dd del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark ol p picture pre q s section small source span strong sub summary sup table tbody td tfoot th thead time track tr u ul video wbr".split(
    " ",
  ),
);
const DROP_CONTENT_TAGS = new Set(
  "applet button form frameset head iframe math noscript object script select style svg template textarea title".split(
    " ",
  ),
);
const GLOBAL_ATTRIBUTES = new Set(["class", "dir", "hidden", "id", "lang", "title"]);
const TAG_ATTRIBUTES = new Map<string, ReadonlySet<string>>([
  ["a", new Set(["download", "href", "hreflang", "rel", "target", "type"])],
  ["audio", new Set(["controls", "loop", "muted", "preload", "src"])],
  ["blockquote", new Set(["cite"])],
  ["col", new Set(["span"])],
  ["del", new Set(["cite", "datetime"])],
  ["details", new Set(["open"])],
  ["img", new Set(["alt", "decoding", "height", "loading", "src", "width"])],
  ["ins", new Set(["cite", "datetime"])],
  ["li", new Set(["value"])],
  ["ol", new Set(["reversed", "start", "type"])],
  ["q", new Set(["cite"])],
  ["source", new Set(["src", "type"])],
  ["td", new Set(["colspan", "rowspan"])],
  ["th", new Set(["colspan", "rowspan", "scope"])],
  ["time", new Set(["datetime"])],
  ["track", new Set(["default", "kind", "label", "src", "srclang"])],
  [
    "video",
    new Set([
      "controls",
      "height",
      "loop",
      "muted",
      "playsinline",
      "poster",
      "preload",
      "src",
      "width",
    ]),
  ],
]);
const BOOLEAN_ATTRIBUTES = new Set(
  "controls default download hidden loop muted open playsinline reversed".split(" "),
);
const URL_ATTRIBUTES = new Set(["cite", "href", "poster", "src"]);
const NUMERIC_ATTRIBUTES = new Set([
  "colspan",
  "height",
  "rowspan",
  "span",
  "start",
  "value",
  "width",
]);
const ENUMERATED_ATTRIBUTES = new Map<string, ReadonlySet<string>>([
  ["decoding", new Set(["async", "auto", "sync"])],
  ["dir", new Set(["auto", "ltr", "rtl"])],
  ["kind", new Set(["captions", "chapters", "descriptions", "metadata", "subtitles"])],
  ["loading", new Set(["eager", "lazy"])],
  ["preload", new Set(["auto", "metadata", "none"])],
  ["scope", new Set(["col", "colgroup", "row", "rowgroup"])],
  ["target", new Set(["_blank", "_parent", "_self", "_top"])],
]);
const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["colon", ":"],
  ["copy", "©"],
  ["gt", ">"],
  ["hellip", "…"],
  ["lt", "<"],
  ["mdash", "—"],
  ["nbsp", " "],
  ["ndash", "–"],
  ["newline", "\n"],
  ["quot", '"'],
  ["reg", "®"],
  ["sol", "/"],
  ["tab", "\t"],
  ["trade", "™"],
]);

function decodeEntities(value: string): string {
  return value.replaceAll(
    /&(?<body>#(?:x[0-9a-f]+|[0-9]+)|[a-z]+);/giu,
    (whole: string, body: string): string => {
      if (body.startsWith("#")) {
        const hex = body[1] === "x" || body[1] === "X",
          code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        return code === 0 || code > 1_114_111 || (code >= 55_296 && code <= 57_343)
          ? "�"
          : String.fromCodePoint(code);
      }
      return NAMED_ENTITIES.get(body.toLowerCase()) ?? whole;
    },
  );
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeUrl(attribute: string, value: string): boolean {
  const normalized = value.replaceAll(/[\t\n\r]/gu, "").replace(/^[\u0000-\u0020]+/u, ""),
    scheme = /^(?<scheme>[a-z][a-z0-9+.-]*):/iu.exec(normalized)?.groups?.scheme?.toLowerCase();
  if (scheme === undefined) {
    return true;
  }
  if (scheme === "http" || scheme === "https") {
    return true;
  }
  if (attribute === "href" && (scheme === "mailto" || scheme === "tel")) {
    return true;
  }
  return (
    scheme === "data" &&
    (attribute === "src" || attribute === "poster") &&
    /^data:image\/(?:avif|gif|jpeg|png|webp)[;,]/iu.test(normalized)
  );
}

function attributeAllowed(tag: string, name: string): boolean {
  return (
    GLOBAL_ATTRIBUTES.has(name) ||
    name.startsWith("aria-") ||
    name.startsWith("data-") ||
    (TAG_ATTRIBUTES.get(tag)?.has(name) ?? false)
  );
}

interface AttributeState {
  kept: string[];
  rel: string | undefined;
  seen: Set<string>;
  targetBlank: boolean;
}

function attributeValueAllowed(name: string, value: string): boolean {
  if (URL_ATTRIBUTES.has(name) && !safeUrl(name, value)) {
    return false;
  }
  if (NUMERIC_ATTRIBUTES.has(name) && !/^[0-9]+$/u.test(value)) {
    return false;
  }
  const enumerated = ENUMERATED_ATTRIBUTES.get(name);
  return enumerated === undefined || enumerated.has(value.toLowerCase());
}

function consumeAttribute(
  tag: string,
  groups: Record<string, string | undefined>,
  state: AttributeState,
): void {
  const name = (groups.name as string).toLowerCase(),
    rawValue = groups.double ?? groups.single ?? groups.bare;
  if (state.seen.has(name)) {
    return;
  }
  state.seen.add(name);
  if (!/^[a-z][a-z0-9_.:-]*$/u.test(name) || !attributeAllowed(tag, name)) {
    return;
  }
  if (rawValue === undefined) {
    if (BOOLEAN_ATTRIBUTES.has(name)) {
      state.kept.push(` ${name}`);
    }
    return;
  }
  const value = decodeEntities(rawValue);
  if (!attributeValueAllowed(name, value)) {
    return;
  }
  if (name === "rel") {
    state.rel = value;
    return;
  }
  if (name === "target" && value.toLowerCase() === "_blank") {
    state.targetBlank = true;
  }
  state.kept.push(` ${name}="${escapeAttribute(value)}"`);
}

function relAttribute(state: AttributeState): string {
  const tokens = new Set(
    (state.rel ?? "")
      .toLowerCase()
      .split(/\s+/u)
      .filter((token) =>
        ["me", "nofollow", "noopener", "noreferrer", "sponsored", "ugc"].includes(token),
      ),
  );
  if (state.targetBlank) {
    tokens.add("noopener");
    tokens.add("noreferrer");
  }
  return tokens.size === 0 ? "" : ` rel="${[...tokens].join(" ")}"`;
}

function sanitizedAttributes(tag: string, source: string): string {
  const state: AttributeState = { kept: [], rel: undefined, seen: new Set(), targetBlank: false };
  for (const match of source.matchAll(
    /(?<name>[^\s"'<>/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'<>=`]+)))?/gu,
  )) {
    consumeAttribute(tag, match.groups as Record<string, string | undefined>, state);
  }
  return state.kept.join("") + (tag === "a" ? relAttribute(state) : "");
}

function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length; i += 1) {
    const ch = html.charAt(i);
    if (quote !== "") {
      if (ch === quote) {
        quote = "";
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

interface SanitizeState {
  dropDepth: number;
  dropTag: string | undefined;
  out: string[];
}

function consumeBogusMarkup(html: string, lt: number, state: SanitizeState): number {
  if (html.startsWith("<!--", lt)) {
    const end = html.indexOf("-->", lt + 4);
    return end === -1 ? html.length : end + 3;
  }
  if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
    const end = html.indexOf(">", lt + 2);
    return end === -1 ? html.length : end + 1;
  }
  if (state.dropTag === undefined) {
    state.out.push("&lt;");
  }
  return lt + 1;
}

function consumeTag(args: {
  html: string;
  lt: number;
  match: RegExpExecArray;
  state: SanitizeState;
}): number {
  const { html, lt, match, state } = args,
    groups = match.groups as Record<string, string | undefined>,
    closing = groups.closing === "/",
    tag = (groups.tag as string).toLowerCase(),
    end = tagEnd(html, lt + match[0].length);
  if (end === -1) {
    return html.length;
  }
  const inner = html.slice(lt + match[0].length, end);
  if (state.dropTag !== undefined) {
    if (tag === state.dropTag) {
      state.dropDepth += closing ? -1 : 1;
      if (state.dropDepth === 0) {
        state.dropTag = undefined;
      }
    }
    return end + 1;
  }
  if (closing) {
    if (ALLOWED_TAGS.has(tag)) {
      state.out.push(`</${tag}>`);
    }
    return end + 1;
  }
  if (DROP_CONTENT_TAGS.has(tag)) {
    state.dropTag = tag;
    state.dropDepth = 1;
    return end + 1;
  }
  if (ALLOWED_TAGS.has(tag)) {
    state.out.push(`<${tag}${sanitizedAttributes(tag, inner)}>`);
  }
  return end + 1;
}

export function sanitizeMarkdownHtml(html: string): string {
  const state: SanitizeState = { dropDepth: 0, dropTag: undefined, out: [] };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      if (state.dropTag === undefined) {
        state.out.push(html.slice(i));
      }
      i = html.length;
    } else {
      if (lt > i && state.dropTag === undefined) {
        state.out.push(html.slice(i, lt));
      }
      const match = /^<(?<closing>\/?)(?<tag>[a-z][a-z0-9-]*)/iu.exec(html.slice(lt));
      i =
        match === null
          ? consumeBogusMarkup(html, lt, state)
          : consumeTag({ html, lt, match, state });
    }
  }
  return state.out.join("");
}
