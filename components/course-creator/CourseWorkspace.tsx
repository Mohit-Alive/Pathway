"use client";

import type { CourseView } from "@/lib/dal/course-creator";
import { CourseStatusBadge, DIFFICULTY_LABEL } from "./status";
import { TocEditor } from "./TocEditor";

export function CourseWorkspace({ course }: { course: CourseView }) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <CourseStatusBadge status={course.status} />
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            {DIFFICULTY_LABEL[course.difficulty]} · {course.estimatedTotalMinutes} min
          </span>
        </div>
        <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{course.title}</h2>
        <p className="mt-1 text-sm font-medium text-slate-500">Topic: {course.topic}</p>
      </div>

      {course.status === "toc_review" ? (
        <TocEditor
          courseId={course.id}
          initialTitle={course.title}
          initialChapters={course.chapters.map((c) => ({
            title: c.title,
            description: c.description,
            estimatedMinutes: c.estimatedMinutes,
          }))}
        />
      ) : (
        <ol className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">
          {course.chapters.map((chapter) => (
            <li key={chapter.outlineId} className="flex items-center justify-between gap-4 p-4 sm:p-5">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-800">
                  {chapter.orderIndex + 1}. {chapter.title}
                </p>
                <p className="truncate text-xs font-medium text-slate-500">{chapter.description}</p>
              </div>
              <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
                {chapter.status.replace("_", " ")}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
