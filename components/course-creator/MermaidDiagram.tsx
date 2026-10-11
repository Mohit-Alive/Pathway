/**
 * Placeholder for Mermaid diagrams: shows the diagram source in a labelled
 * block. Replaced by a real renderer in a follow-up change; the props are the
 * final ones so SectionRenderer does not need to change.
 */
export function MermaidDiagram({ code, title }: { code: string; title?: string }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <figcaption className="border-b border-slate-200 px-4 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
        {title ? `Diagram: ${title}` : "Diagram"}
      </figcaption>
      <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-slate-700">
        <code className="font-mono">{code}</code>
      </pre>
    </figure>
  );
}
