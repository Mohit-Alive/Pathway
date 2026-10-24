"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Circle,
  CircleAlert,
  CircleCheck,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  WandSparkles,
  XCircle,
} from "lucide-react";
import { MAX_REGENERATIONS } from "@/lib/course-creator/schema";
import type { AiChapterStatus } from "@/lib/db/schema";
import type { ChapterView, CourseView } from "@/lib/dal/course-creator";
import { deleteCourse, setCoursePaused, skipChapter, streamGeneration, type GenerationTarget } from "./api";
import { QuizPanel, QuizReview, type QuizReviewData } from "./QuizPanel";
import { SectionRenderer } from "./SectionRenderer";
import { CourseStatusBadge, DIFFICULTY_LABEL } from "./status";
import { TocEditor } from "./TocEditor";

type Phase = "starting" | "writing" | "quiz" | "saving";
interface GeneratingState {
  phase: Phase;
  title?: string;
  isRegeneration: boolean;
}

const PHASE_TEXT: Record<Phase, (title?: string) => string> = {
  starting: () => "Getting ready…",
  writing: (title) => (title ? `Writing "${title}"…` : "Writing the chapter…"),
  quiz: () => "Writing the checkpoint quiz…",
  saving: () => "Saving your chapter…",
};

const STATUS_TEXT: Record<AiChapterStatus, string> = {
  pending: "Not written yet",
  generating_content: "Writing…",
  awaiting_quiz: "Quiz ready",
  complete: "Complete",
  skipped: "Skipped",
  failed: "Failed",
};

function StatusIcon({ status }: { status: AiChapterStatus }) {
  const base = "h-4 w-4 shrink-0";
  switch (status) {
    case "complete":
      return <CircleCheck className={`${base} text-emerald-600`} />;
    case "awaiting_quiz":
      return <CircleAlert className={`${base} text-amber-500`} />;
    case "generating_content":
      return <Loader2 className={`${base} animate-spin text-blue-600`} />;
    case "failed":
      return <XCircle className={`${base} text-red-500`} />;
    case "skipped":
      return <SkipForward className={`${base} text-slate-400`} />;
    default:
      return <Circle className={`${base} text-slate-300`} />;
  }
}

const secondaryButton =
  "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";
const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";

export function CourseWorkspace({ course }: { course: CourseView }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [generating, setGenerating] = useState<GeneratingState | null>(null);
  const [acting, setActing] = useState(false);
  const [reviews, setReviews] = useState<Record<string, QuizReviewData>>({});

  const { chapters } = course;
  const busy = generating !== null || acting;

  const awaitingQuiz = chapters.find((c) => c.status === "awaiting_quiz");
  const nextToWrite = chapters.find((c) => c.status === "pending" || c.status === "failed");
  // Selection is derived, so a freshly written chapter shows up without syncing state in an effect.
  const defaultChapter =
    awaitingQuiz ?? [...chapters].reverse().find((c) => c.sections) ?? null;
  const selected: ChapterView | null =
    chapters.find((c) => c.outlineId === selectedId) ?? defaultChapter;

  // Another tab (or an earlier visit) may still be writing a chapter: poll until it lands.
  const writingElsewhere = !generating && chapters.some((c) => c.status === "generating_content");
  useEffect(() => {
    if (!writingElsewhere) return;
    const id = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(id);
  }, [writingElsewhere, router]);

  async function generate(target: GenerationTarget) {
    setGenerating({ phase: "starting", isRegeneration: target.kind === "regenerate" });
    try {
      const { done } = await streamGeneration(course.id, target, (event) => {
        switch (event.type) {
          case "chapter.start":
            setGenerating({ phase: "writing", title: event.title, isRegeneration: event.isRegeneration });
            break;
          case "content.ready":
            setGenerating((g) => (g ? { ...g, phase: "quiz" } : g));
            break;
          case "quiz.ready":
            setGenerating((g) => (g ? { ...g, phase: "saving" } : g));
            break;
          case "chapter.complete":
            setSelectedId(event.outlineId);
            // A regenerated chapter has a new quiz; the old review no longer applies.
            setReviews((prev) => {
              const next = { ...prev };
              delete next[event.outlineId];
              return next;
            });
            break;
        }
      });
      if (done) toast.success("Every chapter is written.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Generation failed.");
    } finally {
      setGenerating(null);
      router.refresh();
    }
  }

  async function act(action: () => Promise<unknown>, after?: () => void) {
    setActing(true);
    try {
      await action();
      after?.();
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setActing(false);
    }
  }

  const isActive = course.status === "in_progress" || course.status === "failed";
  const canWriteNext = isActive && !awaitingQuiz && Boolean(nextToWrite) && !writingElsewhere;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <CourseStatusBadge status={course.status} />
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              {DIFFICULTY_LABEL[course.difficulty]} · {course.estimatedTotalMinutes} min
            </span>
          </div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">{course.title}</h2>
          <p className="mt-1 text-sm font-medium text-slate-500">Topic: {course.topic}</p>
        </div>

        <div className="flex items-center gap-2">
          {course.status === "in_progress" && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => act(() => setCoursePaused(course.id, true))}>
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
          )}
          {(course.status === "paused" || course.status === "failed") && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => act(() => setCoursePaused(course.id, false))}>
              <Play className="h-3.5 w-3.5" /> Resume
            </button>
          )}
          <button
            type="button"
            className={`${secondaryButton} hover:border-red-200 hover:bg-red-50 hover:text-red-600`}
            disabled={busy}
            onClick={() => {
              if (!window.confirm("Delete this course and all of its progress? This cannot be undone.")) return;
              void act(() => deleteCourse(course.id), () => router.push("/course-creator"));
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      </div>

      {course.status !== "toc_review" && (
        <div
          role="progressbar"
          aria-valuenow={course.progress.percentage}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Course progress"
          className="h-2 overflow-hidden rounded-full bg-slate-100"
        >
          <div
            className="h-full rounded-full bg-blue-600 transition-all"
            style={{ width: `${course.progress.percentage}%` }}
          />
        </div>
      )}

      {/* Live generation status */}
      {generating && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-blue-800">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>
            {generating.isRegeneration && "Regenerating. "}
            {PHASE_TEXT[generating.phase](generating.title)} This usually takes 20 to 60 seconds. You can leave this
            page; it will keep going.
          </span>
        </div>
      )}
      {writingElsewhere && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-blue-800">
          <Loader2 className="h-4 w-4 animate-spin" />A chapter is still being written. This page updates by itself.
        </div>
      )}
      {course.status === "failed" && course.lastError && !generating && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700">
          {course.lastError} Use Retry on the failed chapter, or skip it.
        </div>
      )}
      {course.status === "complete" && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-800">
          Course complete. Every chapter is finished or skipped.
        </div>
      )}

      {/* Outline review */}
      {course.status === "toc_review" ? (
        <TocEditor
          courseId={course.id}
          initialTitle={course.title}
          initialChapters={chapters.map((c) => ({
            title: c.title,
            description: c.description,
            estimatedMinutes: c.estimatedMinutes,
          }))}
          onStart={() => void generate({ kind: "next" })}
          disabled={busy}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* Chapter list */}
          <nav aria-label="Chapters" className="h-fit rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
            <ol className="space-y-1">
              {chapters.map((chapter) => {
                const isSelected = selected?.outlineId === chapter.outlineId;
                return (
                  <li key={chapter.outlineId}>
                    <button
                      type="button"
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => setSelectedId(chapter.outlineId)}
                      className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                        isSelected ? "bg-blue-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="mt-0.5">
                        <StatusIcon status={chapter.status} />
                      </span>
                      <span className="min-w-0">
                        <span className={`block text-sm font-bold ${isSelected ? "text-blue-700" : "text-slate-800"}`}>
                          {chapter.orderIndex + 1}. {chapter.title}
                        </span>
                        <span className="block text-[11px] font-semibold text-slate-400">
                          {STATUS_TEXT[chapter.status]} · {chapter.estimatedMinutes} min
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          {/* Reader */}
          <div className="min-w-0 space-y-6">
            {selected ? (
              <>
                <header className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                        Chapter {selected.orderIndex + 1} of {chapters.length}
                      </p>
                      <h3 className="text-2xl font-extrabold tracking-tight text-slate-900">{selected.title}</h3>
                      <p className="mt-1 text-sm font-medium text-slate-500">{selected.description}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selected.status === "failed" && !busy && course.status !== "paused" && (
                        <button type="button" className={secondaryButton} onClick={() => void generate({ kind: "retry", chapterId: selected.outlineId })}>
                          <RotateCcw className="h-3.5 w-3.5" /> Retry
                        </button>
                      )}
                      {(selected.status === "awaiting_quiz" || selected.status === "complete") && course.status !== "paused" && (
                        <button
                          type="button"
                          className={secondaryButton}
                          disabled={busy || selected.regenerationCount >= MAX_REGENERATIONS}
                          title={
                            selected.regenerationCount >= MAX_REGENERATIONS
                              ? "Regeneration limit reached"
                              : `Rewrite this chapter (${MAX_REGENERATIONS - selected.regenerationCount} left)`
                          }
                          onClick={() => {
                            if (selected.status === "complete" && !window.confirm("Regenerating replaces this chapter and asks you to retake its quiz. Continue?")) return;
                            void generate({ kind: "regenerate", chapterId: selected.outlineId });
                          }}
                        >
                          <WandSparkles className="h-3.5 w-3.5" /> Regenerate
                        </button>
                      )}
                      {isActive &&
                        (selected.status === "pending" || selected.status === "failed" || selected.status === "awaiting_quiz") && (
                          <button
                            type="button"
                            className={secondaryButton}
                            disabled={busy}
                            onClick={() => {
                              if (!window.confirm("Skip this chapter? You can't undo this.")) return;
                              void act(() => skipChapter(course.id, selected.outlineId));
                            }}
                          >
                            <SkipForward className="h-3.5 w-3.5" /> Skip
                          </button>
                        )}
                    </div>
                  </div>
                  {selected.lastGenerationError && selected.status !== "complete" && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
                      {selected.lastGenerationError}
                    </p>
                  )}
                </header>

                {selected.sections ? (
                  <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                    <SectionRenderer sections={selected.sections} />
                  </article>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-500">
                    {selected.status === "skipped"
                      ? "You skipped this chapter."
                      : selected.status === "generating_content"
                        ? "This chapter is being written…"
                        : "This chapter has not been written yet. Chapters are written in order, one at a time."}
                  </div>
                )}

                {selected.status === "awaiting_quiz" && selected.quiz && (
                  <QuizPanel
                    key={`${selected.outlineId}-v${selected.quiz.version}`}
                    courseId={course.id}
                    chapterId={selected.outlineId}
                    quiz={selected.quiz}
                    disabled={busy || course.status === "paused"}
                    onPassed={(review) => {
                      setReviews((prev) => ({ ...prev, [selected.outlineId]: review }));
                      router.refresh();
                    }}
                  />
                )}
                {selected.status === "complete" && reviews[selected.outlineId] && (
                  <QuizReview review={reviews[selected.outlineId]} />
                )}
              </>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-500">
                Pick a chapter on the left.
              </div>
            )}

            {canWriteNext && nextToWrite && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Up next</p>
                  <p className="truncate text-sm font-bold text-slate-900">
                    {nextToWrite.orderIndex + 1}. {nextToWrite.title}
                  </p>
                </div>
                <button type="button" className={primaryButton} disabled={busy} onClick={() => void generate({ kind: "next" })}>
                  {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
                  {nextToWrite.status === "failed" ? "Try this chapter again" : "Write this chapter"}
                </button>
              </div>
            )}
            {!canWriteNext && awaitingQuiz && isActive && selected?.outlineId !== awaitingQuiz.outlineId && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
                Pass the quiz for &ldquo;{awaitingQuiz.title}&rdquo; to unlock the next chapter.{" "}
                <button type="button" className="underline" onClick={() => setSelectedId(awaitingQuiz.outlineId)}>
                  Go to quiz
                </button>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
