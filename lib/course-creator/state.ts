import type {
  AiChapterStatus,
  AiCourseStatus,
  StoredQuizQuestion,
} from "../db/schema/ai-courses";
import { CourseCreatorConflictError, CourseCreatorValidationError } from "./errors";
import {
  MAX_GENERATION_ATTEMPTS,
  MAX_REGENERATIONS,
  QUIZ_PASS_MARK,
  STALE_GENERATION_MINUTES,
} from "./schema";

/**
 * The Course Creator's state machine, as pure functions.
 *
 * The DAL (lib/dal/course-creator.ts) loads rows, asks these functions what is
 * allowed, then writes. Keeping the rules here means they can be tested
 * exhaustively without a database, and there is exactly one place that decides
 * "can this chapter be generated right now?".
 *
 * Chapter lifecycle:
 *   pending -> generating_content -> awaiting_quiz -> complete
 *                  |                     ^   |
 *                  v                     |   +--(regenerate)--> generating_content
 *                failed --(retry)--------+
 *   pending|failed|awaiting_quiz -> skipped
 */

export interface ChapterState {
  outlineId: string;
  orderIndex: number;
  status: AiChapterStatus;
  generationAttempts: number;
  regenerationCount: number;
}

export type GenerationMode = "next" | "retry" | "regenerate";

export type GenerationPlan =
  | { kind: "done" }
  | {
      kind: "generate";
      chapter: ChapterState;
      /** Statuses the atomic claim may flip from, so a concurrent request loses the race. */
      claimableFrom: AiChapterStatus[];
      resetAttempts: boolean;
      isRegeneration: boolean;
    };

export function byOrder<T extends { orderIndex: number }>(chapters: T[]): T[] {
  return chapters.slice().sort((a, b) => a.orderIndex - b.orderIndex);
}

/** First chapter, in order, that still needs to be generated. */
export function nextActionableChapter<T extends ChapterState>(chapters: T[]): T | undefined {
  return byOrder(chapters).find((c) => c.status === "pending" || c.status === "failed");
}

/** True when a chapter has been "generating" so long that its worker must have died. */
export function isStaleGeneration(
  startedAt: Date | null | undefined,
  now: Date = new Date()
): boolean {
  if (!startedAt) return true;
  return now.getTime() - startedAt.getTime() > STALE_GENERATION_MINUTES * 60_000;
}

/**
 * Course status implied by its chapters. A paused course stays paused until
 * resumed; otherwise: all chapters finished -> complete, only failures left
 * (nothing pending) -> failed, anything else -> in_progress.
 */
export function deriveCourseStatus(
  chapters: Pick<ChapterState, "status">[],
  current: AiCourseStatus
): AiCourseStatus {
  if (chapters.length === 0) return current;
  const remaining = chapters.filter((c) => c.status !== "complete" && c.status !== "skipped");
  if (remaining.length === 0) return "complete";
  if (current === "paused") return "paused";
  const anyFailed = remaining.some((c) => c.status === "failed");
  const anyPending = remaining.some((c) => c.status === "pending");
  return anyFailed && !anyPending ? "failed" : "in_progress";
}

function findChapter(chapters: ChapterState[], outlineId: string | undefined): ChapterState {
  const chapter = chapters.find((c) => c.outlineId === outlineId);
  if (!chapter) throw new CourseCreatorConflictError("Chapter not found in this course");
  return chapter;
}

/**
 * Decide what a generate / retry / regenerate request should do, or throw a
 * conflict explaining why it cannot. Stale generations must be recovered
 * before calling this.
 */
export function planGeneration(args: {
  courseStatus: AiCourseStatus;
  chapters: ChapterState[];
  mode: GenerationMode;
  targetOutlineId?: string;
}): GenerationPlan {
  const { courseStatus, chapters, mode } = args;

  if (mode === "next" && courseStatus === "complete") return { kind: "done" };
  if (courseStatus === "paused") {
    throw new CourseCreatorConflictError(
      mode === "next"
        ? "Resume the course before generating the next chapter"
        : mode === "retry"
          ? "Resume the course before retrying"
          : "Resume the course before regenerating"
    );
  }
  if (courseStatus === "toc_review" && mode !== "next") {
    throw new CourseCreatorConflictError("Start the course first");
  }

  const generating = chapters.some((c) => c.status === "generating_content");

  if (mode === "next") {
    if (generating) throw new CourseCreatorConflictError("A chapter is already being generated");
    if (chapters.some((c) => c.status === "awaiting_quiz")) {
      throw new CourseCreatorConflictError("Pass the current chapter's quiz before unlocking the next one");
    }
    const chapter = nextActionableChapter(chapters);
    if (!chapter) return { kind: "done" };
    if (chapter.status === "failed" && chapter.generationAttempts >= MAX_GENERATION_ATTEMPTS) {
      throw new CourseCreatorConflictError(
        `"${chapter.outlineId}" failed ${MAX_GENERATION_ATTEMPTS} times. Retry it manually, skip it, or try again later`
      );
    }
    return {
      kind: "generate",
      chapter,
      claimableFrom: ["pending", "failed"],
      resetAttempts: false,
      isRegeneration: false,
    };
  }

  const chapter = findChapter(chapters, args.targetOutlineId);

  if (mode === "retry") {
    if (chapter.status !== "failed") throw new CourseCreatorConflictError("Only failed chapters can be retried");
    if (chapters.some((c) => c !== chapter && (c.status === "generating_content" || c.status === "awaiting_quiz"))) {
      throw new CourseCreatorConflictError("Finish the current chapter before retrying another one");
    }
    // A manual retry grants a fresh attempt budget.
    return { kind: "generate", chapter, claimableFrom: ["failed"], resetAttempts: true, isRegeneration: false };
  }

  // regenerate
  if (chapter.status !== "awaiting_quiz" && chapter.status !== "complete") {
    throw new CourseCreatorConflictError("Only chapters that have already been written can be regenerated");
  }
  if (chapter.regenerationCount >= MAX_REGENERATIONS) {
    throw new CourseCreatorConflictError(`This chapter has reached the limit of ${MAX_REGENERATIONS} regenerations`);
  }
  if (generating) throw new CourseCreatorConflictError("Another chapter is being generated right now");
  return {
    kind: "generate",
    chapter,
    claimableFrom: ["awaiting_quiz", "complete"],
    resetAttempts: false,
    isRegeneration: true,
  };
}

/** Whether a chapter may be skipped right now (throws a conflict if not). */
export function assertCanSkip(courseStatus: AiCourseStatus, chapter: Pick<ChapterState, "status">): void {
  if (courseStatus === "toc_review") throw new CourseCreatorConflictError("Start the course before skipping chapters");
  if (courseStatus === "paused") throw new CourseCreatorConflictError("Resume the course before skipping chapters");
  if (chapter.status === "complete") throw new CourseCreatorConflictError("A completed chapter cannot be skipped");
  if (chapter.status === "skipped") throw new CourseCreatorConflictError("This chapter is already skipped");
  if (chapter.status === "generating_content") {
    throw new CourseCreatorConflictError("This chapter is being generated right now");
  }
}

// ---------------------------------------------------------------- quiz

export interface QuizAnswer {
  questionIndex: number;
  selected: string;
}

export interface QuestionResult {
  questionIndex: number;
  selected: string;
  isCorrect: boolean;
  /** Only revealed once the learner has passed, so a failed attempt cannot be used to read the key. */
  correctAnswer: string | null;
  explanation: string | null;
}

export interface QuizScore {
  score: number;
  passed: boolean;
  correctCount: number;
  total: number;
  results: QuestionResult[];
}

/** Validate a submission against the stored quiz and score it. Throws on malformed input. */
export function scoreQuiz(questions: StoredQuizQuestion[], answers: QuizAnswer[]): QuizScore {
  const byIndex = new Map<number, string>();
  for (const answer of answers) {
    if (answer.questionIndex >= questions.length) {
      throw new CourseCreatorValidationError(`Question ${answer.questionIndex + 1} does not exist`);
    }
    if (byIndex.has(answer.questionIndex)) {
      throw new CourseCreatorValidationError(`Question ${answer.questionIndex + 1} was answered twice`);
    }
    if (!questions[answer.questionIndex].options.includes(answer.selected)) {
      throw new CourseCreatorValidationError(
        `Answer for question ${answer.questionIndex + 1} is not one of its options`
      );
    }
    byIndex.set(answer.questionIndex, answer.selected);
  }
  if (byIndex.size !== questions.length) {
    throw new CourseCreatorValidationError("Answer every question before submitting");
  }

  const total = questions.length;
  const correctCount = questions.filter((q, i) => byIndex.get(i) === q.correctAnswer).length;
  const score = total ? Math.round((correctCount / total) * 100) : 0;
  const passed = score >= QUIZ_PASS_MARK;

  const results = questions.map((q, i): QuestionResult => {
    const selected = byIndex.get(i) ?? "";
    return {
      questionIndex: i,
      selected,
      isCorrect: selected === q.correctAnswer,
      correctAnswer: passed ? q.correctAnswer : null,
      explanation: passed ? q.explanation : null,
    };
  });

  return { score, passed, correctCount, total, results };
}
