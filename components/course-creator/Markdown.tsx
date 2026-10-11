import type { ReactNode } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/course-creator/markdown";

/**
 * Renders AI-written markdown as React elements. Text is only ever passed as
 * React children (which escapes it); there is no dangerouslySetInnerHTML here.
 */

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return node.value;
      case "code":
        return (
          <code
            key={i}
            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.88em] font-semibold text-slate-800"
          >
            {node.value}
          </code>
        );
      case "bold":
        return (
          <strong key={i} className="font-bold text-slate-900">
            {renderInline(node.children)}
          </strong>
        );
      case "italic":
        return <em key={i}>{renderInline(node.children)}</em>;
      case "link":
        return (
          <a
            key={i}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="font-semibold text-blue-600 underline underline-offset-2 hover:text-blue-700"
          >
            {renderInline(node.children)}
          </a>
        );
    }
  });
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.type) {
    case "heading":
      return block.level <= 2 ? (
        <h3 key={key} className="mt-6 text-lg font-bold text-slate-900">
          {renderInline(block.children)}
        </h3>
      ) : (
        <h4 key={key} className="mt-5 text-base font-bold text-slate-900">
          {renderInline(block.children)}
        </h4>
      );

    case "paragraph":
      return (
        <p key={key} className="leading-relaxed text-slate-700">
          {renderInline(block.children)}
        </p>
      );

    case "code":
      return (
        <div key={key} className="overflow-hidden rounded-xl bg-slate-900 shadow-sm">
          {block.lang && (
            <div className="border-b border-slate-700/70 px-4 py-1.5 text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
              {block.lang}
            </div>
          )}
          <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-slate-100">
            <code className="font-mono">{block.code}</code>
          </pre>
        </div>
      );

    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`space-y-1.5 pl-6 text-slate-700 marker:font-semibold marker:text-slate-400 ${
            block.ordered ? "list-decimal" : "list-disc"
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-1 leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </Tag>
      );
    }

    case "quote":
      return (
        <blockquote key={key} className="border-l-4 border-slate-200 pl-4 italic text-slate-600">
          {renderInline(block.children)}
        </blockquote>
      );

    case "table":
      return (
        <div key={key} className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-50">
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} className="border-b border-slate-200 px-3 py-2 font-bold text-slate-800">
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-b border-slate-100 last:border-0">
                  {row.map((cell, c) => (
                    <td key={c} className="px-3 py-2 align-top text-slate-700">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function Markdown({ source }: { source: string }) {
  return <div className="space-y-4 text-[15px]">{parseMarkdown(source).map(renderBlock)}</div>;
}
