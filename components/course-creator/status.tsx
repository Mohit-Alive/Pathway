import type { AiCourseStatus, CourseDifficulty } from "@/lib/db/schema";

export const DIFFICULTY_LABEL: Record<CourseDifficulty, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const COURSE_STATUS: Record<AiCourseStatus, { label: string; className: string }> = {
  toc_review: { label: "Outline ready", className: "bg-violet-50 text-violet-700 border-violet-200" },
  in_progress: { label: "In progress", className: "bg-blue-50 text-blue-700 border-blue-200" },
  paused: { label: "Paused", className: "bg-slate-100 text-slate-600 border-slate-200" },
  complete: { label: "Complete", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  failed: { label: "Needs attention", className: "bg-red-50 text-red-700 border-red-200" },
};

export function CourseStatusBadge({ status }: { status: AiCourseStatus }) {
  const { label, className } = COURSE_STATUS[status];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${className}`}
    >
      {label}
    </span>
  );
}
