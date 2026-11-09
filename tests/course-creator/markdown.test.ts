import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "../../lib/course-creator/markdown";

describe("safeHref", () => {
  it("allows http, https and mailto only", () => {
    expect(safeHref("https://docs.docker.com/")).toBe("https://docs.docker.com/");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHref("/relative/path")).toBeNull();
    expect(safeHref("not a url")).toBeNull();
  });
});

describe("parseInline", () => {
  it("parses code, bold, italic and links", () => {
    expect(parseInline("run `npm i` for **fast** and *safe* [docs](https://a.dev)")).toEqual([
      { type: "text", value: "run " },
      { type: "code", value: "npm i" },
      { type: "text", value: " for " },
      { type: "bold", children: [{ type: "text", value: "fast" }] },
      { type: "text", value: " and " },
      { type: "italic", children: [{ type: "text", value: "safe" }] },
      { type: "text", value: " " },
      { type: "link", href: "https://a.dev", children: [{ type: "text", value: "docs" }] },
    ]);
  });

  it("nests code inside bold", () => {
    expect(parseInline("**use `x`**")).toEqual([
      { type: "bold", children: [{ type: "text", value: "use " }, { type: "code", value: "x" }] },
    ]);
  });

  it("downgrades unsafe links to plain text instead of rendering them", () => {
    const nodes = parseInline("[click](javascript:evil)");
    expect(nodes.some((n) => n.type === "link")).toBe(false);
    expect(nodes).toEqual([{ type: "text", value: "[click](javascript:evil)" }]);
  });

  it("does not treat arithmetic asterisks as emphasis", () => {
    expect(parseInline("2 * 3 * 4")).toEqual([{ type: "text", value: "2 * 3 * 4" }]);
  });

  it("keeps raw HTML as literal text (the renderer escapes it)", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([
      { type: "text", value: "<img src=x onerror=alert(1)>" },
    ]);
  });
});

describe("parseMarkdown", () => {
  it("parses a fenced code block with its language, including an unclosed fence", () => {
    expect(parseMarkdown("```Python\nprint('hi')\n```")).toEqual([
      { type: "code", lang: "python", code: "print('hi')" },
    ]);
    expect(parseMarkdown("```bash\nls -la")).toEqual([{ type: "code", lang: "bash", code: "ls -la" }]);
  });

  it("does not parse markdown inside code fences", () => {
    const [block] = parseMarkdown("```\n# not a heading\n- not a list\n```");
    expect(block).toEqual({ type: "code", lang: "", code: "# not a heading\n- not a list" });
  });

  it("parses headings, paragraphs and soft-wrapped lines", () => {
    const blocks = parseMarkdown("## Title\n\nfirst line\nsecond line\n\nnext paragraph");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "paragraph"]);
    expect(blocks[1]).toEqual({ type: "paragraph", children: [{ type: "text", value: "first line second line" }] });
  });

  it("parses bullet and numbered lists, loose lists and wrapped items", () => {
    const [ul] = parseMarkdown("- one\n- two\n  wrapped\n\n- three");
    expect(ul).toMatchObject({ type: "list", ordered: false });
    expect(ul.type === "list" && ul.items).toHaveLength(3);
    expect(ul.type === "list" && ul.items[1]).toEqual([{ type: "text", value: "two wrapped" }]);

    const [ol] = parseMarkdown("1. a\n2) b");
    expect(ol).toMatchObject({ type: "list", ordered: true });
  });

  it("parses typographic bullets (a real model output, one bullet per line)", () => {
    const raw =
      "• **Forgetting `.`** at the end of `docker build` – Docker then looks in the wrong context.\n" +
      "• **Hard‑coding host paths** in `COPY` – use relative paths inside the build context.\n" +
      "• **Running as root** inside containers – add a non‑root user.\n\n" +
      "These slip‑ups often cause confusing errors.";
    const blocks = parseMarkdown(raw);
    expect(blocks.map((b) => b.type)).toEqual(["list", "paragraph"]);
    const list = blocks[0];
    expect(list.type === "list" && list.ordered).toBe(false);
    expect(list.type === "list" && list.items).toHaveLength(3);
    expect(list.type === "list" && list.items[0][0]).toEqual({
      type: "bold",
      children: [{ type: "text", value: "Forgetting " }, { type: "code", value: "." }],
    });
  });

  it("does not mistake **bold** at the start of a line for a bullet", () => {
    expect(parseMarkdown("**Bold** start of a paragraph")[0].type).toBe("paragraph");
  });

  it("separates a list from the paragraph that follows it", () => {
    const blocks = parseMarkdown("- a\n- b\nplain text after");
    expect(blocks.map((b) => b.type)).toEqual(["list", "paragraph"]);
  });

  it("parses GFM tables with escaped pipes", () => {
    const [table] = parseMarkdown("| Cmd | Does |\n|---|:--:|\n| `a\\|b` | pipes |\n| ls | lists |");
    expect(table.type).toBe("table");
    if (table.type !== "table") return;
    expect(table.header).toHaveLength(2);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0][0]).toEqual([{ type: "code", value: "a|b" }]);
  });

  it("parses blockquotes", () => {
    expect(parseMarkdown("> a\n> b")).toEqual([
      { type: "quote", children: [{ type: "text", value: "a b" }] },
    ]);
  });

  it("returns no blocks for empty input and tolerates CRLF", () => {
    expect(parseMarkdown("")).toEqual([]);
    expect(parseMarkdown("a\r\n\r\nb")).toHaveLength(2);
  });
});
