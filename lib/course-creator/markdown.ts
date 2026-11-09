/**
 * A small, dependency-free markdown parser for AI-written chapter text.
 *
 * It produces a typed AST rather than an HTML string, and the renderer
 * (components/course-creator/Markdown.tsx) turns that AST into React elements.
 * Because nothing is ever injected as raw HTML, a model that emits
 * "<script>" or "<img onerror=...>" just gets those characters shown as text.
 *
 * Supported: headings, paragraphs, bullet/numbered lists, blockquotes, GFM
 * tables, fenced code blocks, and inline code / bold / italic / links.
 * Deliberately unsupported: raw HTML, images, nested lists (flattened).
 */

export type Inline =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "code"; lang: string; code: string }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "quote"; children: Inline[] }
  | { type: "table"; header: Inline[][]; rows: Inline[][][] };

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** Only absolute http(s)/mailto links are rendered as links; javascript:, data: etc. are not. */
export function safeHref(href: string): string | null {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(href.trim()).protocol) ? href.trim() : null;
  } catch {
    return null;
  }
}

const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(\*[^*\s][^*\n]*?\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;
const LINK_RE = /^\[([^\]]+)\]\(([^)]+)\)$/;

export function parseInline(text: string): Inline[] {
  const nodes: Inline[] = [];
  let last = 0;

  for (const match of text.matchAll(INLINE_RE)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push({ type: "text", value: text.slice(last, start) });
    const token = match[0];

    if (match[1]) {
      nodes.push({ type: "code", value: token.slice(1, -1) });
    } else if (match[2]) {
      nodes.push({ type: "bold", children: parseInline(token.slice(2, -2)) });
    } else if (match[3]) {
      nodes.push({ type: "italic", children: parseInline(token.slice(1, -1)) });
    } else {
      const link = token.match(LINK_RE);
      const href = link ? safeHref(link[2]) : null;
      if (link && href) nodes.push({ type: "link", href, children: parseInline(link[1]) });
      else nodes.push({ type: "text", value: token }); // unsafe or malformed link: show as plain text
    }
    last = start + token.length;
  }

  if (last < text.length) nodes.push({ type: "text", value: text.slice(last) });
  return nodes;
}

const FENCE_OPEN_RE = /^\s*```\s*([^\s`]*)/;
const FENCE_CLOSE_RE = /^\s*```\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
// Models often emit typographic bullets ("• item") instead of "- item".
const UL_RE = /^\s*[-*+•‣◦▪●]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/\\\|/g, "\u0000")
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.replace(/\u0000/g, "|").trim());
}

function startsTable(lines: string[], i: number): boolean {
  return (
    lines[i].includes("|") &&
    i + 1 < lines.length &&
    lines[i + 1].includes("|") &&
    TABLE_SEP_RE.test(lines[i + 1])
  );
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    FENCE_OPEN_RE.test(line) ||
    HEADING_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line) ||
    QUOTE_RE.test(line) ||
    startsTable(lines, i)
  );
}

export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(FENCE_OPEN_RE);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE_CLOSE_RE.test(lines[i])) code.push(lines[i++]);
      i++; // closing fence (or end of input for an unclosed block)
      blocks.push({ type: "code", lang: fence[1].toLowerCase(), code: code.join("\n").replace(/\n+$/, "") });
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (startsTable(lines, i)) {
      const header = splitRow(lines[i]).map(parseInline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]).map(parseInline));
        i++;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) quoted.push(lines[i++].replace(QUOTE_RE, "$1"));
      blocks.push({ type: "quote", children: parseInline(quoted.join(" ").trim()) });
      continue;
    }

    const isUl = UL_RE.test(line);
    if (isUl || OL_RE.test(line)) {
      const itemRe = isUl ? UL_RE : OL_RE;
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i];
        const item = current.match(itemRe);
        if (item) {
          items.push(item[1]);
          i++;
        } else if (!current.trim() && i + 1 < lines.length && itemRe.test(lines[i + 1])) {
          i++; // blank line inside a "loose" list
        } else if (current.trim() && /^\s{2,}\S/.test(current) && !startsBlock(lines, i) && items.length) {
          items[items.length - 1] += ` ${current.trim()}`; // wrapped continuation line
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: !isUl, items: items.map(parseInline) });
      continue;
    }

    const paragraph: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) paragraph.push(lines[i++].trim());
    blocks.push({ type: "paragraph", children: parseInline(paragraph.join(" ")) });
  }

  return blocks;
}
