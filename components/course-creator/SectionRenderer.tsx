import { AlertTriangle, Lightbulb, Sparkles } from "lucide-react";
import type { ContentSection } from "@/lib/db/schema";
import { Markdown } from "./Markdown";
import { MermaidDiagram } from "./MermaidDiagram";

const CALLOUT_STYLES = {
  insight: {
    icon: Lightbulb,
    label: "Insight",
    box: "border-blue-200 bg-blue-50",
    accent: "text-blue-700",
  },
  tip: {
    icon: Sparkles,
    label: "Tip",
    box: "border-emerald-200 bg-emerald-50",
    accent: "text-emerald-700",
  },
  warning: {
    icon: AlertTriangle,
    label: "Watch out",
    box: "border-amber-200 bg-amber-50",
    accent: "text-amber-700",
  },
} as const;

/** Renders a generated chapter: text sections, callout cards and diagrams, in order. */
export function SectionRenderer({ sections }: { sections: ContentSection[] }) {
  return (
    <div className="space-y-8">
      {sections.map((section, index) => {
        if (section.type === "text") {
          return (
            <section key={index} className="space-y-3">
              {section.title && (
                <h3 className="text-xl font-extrabold tracking-tight text-slate-900">{section.title}</h3>
              )}
              <Markdown source={section.markdown} />
            </section>
          );
        }

        if (section.type === "callout") {
          const style = CALLOUT_STYLES[section.style];
          const Icon = style.icon;
          return (
            <aside key={index} className={`rounded-xl border p-4 ${style.box}`}>
              <div className={`mb-1.5 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider ${style.accent}`}>
                <Icon className="h-4 w-4" />
                {section.title || style.label}
              </div>
              <Markdown source={section.markdown} />
            </aside>
          );
        }

        return <MermaidDiagram key={index} code={section.code} title={section.title} />;
      })}
    </div>
  );
}
