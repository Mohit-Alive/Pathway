import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "@/components/course-creator/Markdown";
import { SectionRenderer } from "@/components/course-creator/SectionRenderer";
import type { ContentSection } from "@/lib/db/schema";

describe("Markdown renderer", () => {
  it("escapes raw HTML a model might emit instead of executing it", () => {
    const html = renderToStaticMarkup(
      <Markdown source={'Hello <script>alert(1)</script> and <img src=x onerror=alert(2)>'} />
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
  });

  it("escapes HTML inside code fences and inline code", () => {
    const html = renderToStaticMarkup(<Markdown source={"```html\n<div onclick=evil()>x</div>\n```\n\n`<b>hi</b>`"} />);
    expect(html).not.toContain("<div onclick");
    expect(html).not.toContain("<b>hi</b>");
    expect(html).toContain("&lt;div onclick=evil()&gt;");
  });

  it("never renders a javascript: link as an anchor", () => {
    const html = renderToStaticMarkup(<Markdown source="[click me](javascript:alert(1))" />);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain('href="javascript');
  });

  it("renders safe links with a hardened rel and a new tab", () => {
    const html = renderToStaticMarkup(<Markdown source="[docs](https://docs.docker.com/)" />);
    expect(html).toContain('href="https://docs.docker.com/"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('target="_blank"');
  });

  it("renders lists, tables and bold text", () => {
    const html = renderToStaticMarkup(
      <Markdown source={"- **one**\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |"} />
    );
    expect(html).toContain("<ul");
    expect(html).toContain("<strong");
    expect(html).toContain("<table");
    expect(html).toContain("<th");
  });
});

describe("SectionRenderer", () => {
  const sections: ContentSection[] = [
    { type: "text", title: "Why it matters", markdown: "Body text." },
    { type: "callout", style: "warning", title: "Careful", markdown: "Do not do this." },
    { type: "mermaid", title: "Flow", code: 'flowchart TD\n  A["a"] --> B["b"]' },
  ];

  it("renders every section type in order", () => {
    const html = renderToStaticMarkup(<SectionRenderer sections={sections} />);
    const order = ["Why it matters", "Careful", "Diagram: Flow"].map((s) => html.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("escapes hostile text in titles and diagram source", () => {
    const html = renderToStaticMarkup(
      <SectionRenderer
        sections={[
          { type: "text", title: "<script>1</script>", markdown: "x" },
          { type: "mermaid", title: "<b>t</b>", code: "flowchart TD\n  A[\"<i>x</i>\"] --> B" },
        ]}
      />
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b>t</b>");
    expect(html).not.toContain("<i>x</i>");
  });
});
