import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { withDbRetry } from "@/lib/db/retry";
import {
  aiChapters,
  aiCourses,
  aiQuizAttempts,
  aiQuizzes,
  type AiChapter,
  type AiChapterStatus,
  type AiCourse,
  type AiCourseStatus,
  type ContentSection,
  type CourseDifficulty,
  type StoredQuizQuestion,
} from "@/lib/db/schema";
import {
  CourseCreatorConflictError,
  CourseCreatorNotFoundError,
  CourseCreatorRateLimitError,
} from "@/lib/course-creator/errors";
import type {
  ContentOutput,
  OutlineOutput,
  OutlineSubtopic,
  QuizQuestionOutput,
  QuizSubmitInput,
  TocInput,
} from "@/lib/course-creator/schema";
import {
  assertCanSkip,
  byOrder,
  deriveCourseStatus,
  isStaleGeneration,
  planGeneration,
  scoreQuiz,
  type ChapterState,
  type GenerationMode,
  type QuestionResult,
} from "@/lib/course-creator/state";

/**
 * Data Access Layer for the Course Creator.
 *
 * Every function resolves the caller with requireUser() and scopes every query
 * to that user, so a course id alone never grants access. Quiz answer keys
 * (correctAnswer / explanation) are never selected into the views returned
 * here; they only leave the server inside submitQuiz() after a passing attempt.
 */

const OUTLINES_PER_HOUR = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------- view types

export interface PublicQuizQuestion {
  index: number;
  question: string;
  options: string[];
}

export interface ChapterView {
  outlineId: string;
  orderIndex: number;
  title: string;
  description: string;
  summary: string | null;
  estimatedMinutes: number;
  status: AiChapterStatus;
  generationAttempts: number;
  regenerationCount: number;
  lastGenerationError: string | null;
  sections: ContentSection[] | null;
  /** Present only while the chapter is awaiting its quiz. */
  quiz: { version: number; questions: PublicQuizQuestion[]; attempts: number; lastScore: number | null } | null;
}

export interface CourseProgress {
  total: number;
  completed: number;
  skipped: number;
  awaitingQuiz: number;
  pending: number;
  percentage: number;
}

export interface CourseView {
  id: string;
  topic: string;
  title: string;
  difficulty: CourseDifficulty;
  status: AiCourseStatus;
  estimatedTotalMinutes: number;
  currentChapterIndex: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  chapters: ChapterView[];
  progress: CourseProgress;
}

export interface CourseSummary {
  id: string;
  topic: string;
  title: string;
  difficulty: CourseDifficulty;
  status: AiCourseStatus;
  estimatedTotalMinutes: number;
  updatedAt: Date;
  progress: CourseProgress;
}

export interface QuizSubmissionResult {
  score: number;
  passed: boolean;
  correctCount: number;
  totalQuestions: number;
  attemptsCount: number;
  results: QuestionResult[];
  chapterStatus: AiChapterStatus;
  courseStatus: AiCourseStatus;
}

export interface GenerationClaim {
  course: AiCourse;
  chapter: AiChapter;
  isRegeneration: boolean;
  /** Status to restore if a regeneration fails, so the existing chapter survives. */
  previousStatus: AiChapterStatus;
  hadContent: boolean;
  toc: OutlineSubtopic[];
  completedSummaries: string[];
  current: OutlineSubtopic;
}

export type ClaimResult = { kind: "done" } | { kind: "claimed"; claim: GenerationClaim };

// ---------------------------------------------------------------- helpers

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

function toChapterState(c: AiChapter): ChapterState {
  return {
    outlineId: c.outlineId,
    orderIndex: c.orderIndex,
    status: c.status,
    generationAttempts: c.generationAttempts,
    regenerationCount: c.regenerationCount,
  };
}

function toSubtopic(c: AiChapter): OutlineSubtopic {
  return { id: c.outlineId, title: c.title, description: c.description, estimatedMinutes: Math.max(1, c.estimatedMinutes) };
}

function computeProgress(chapters: Pick<AiChapter, "status">[]): CourseProgress {
  const count = (...s: AiChapterStatus[]) => chapters.filter((c) => s.includes(c.status)).length;
  const total = chapters.length;
  const completed = count("complete");
  const skipped = count("skipped");
  return {
    total,
    completed,
    skipped,
    awaitingQuiz: count("awaiting_quiz"),
    pending: count("pending", "failed"),
    percentage: total ? Math.round(((completed + skipped) / total) * 100) : 0,
  };
}

async function getOwnedCourse(userId: string, courseId: string): Promise<AiCourse> {
  if (!UUID_RE.test(courseId)) throw new CourseCreatorNotFoundError();
  const [course] = await withDbRetry(() =>
    db
      .select()
      .from(aiCourses)
      .where(and(eq(aiCourses.id, courseId), eq(aiCourses.userId, userId)))
      .limit(1)
  );
  if (!course) throw new CourseCreatorNotFoundError();
  return course;
}

async function loadChapters(courseId: string): Promise<AiChapter[]> {
  return withDbRetry(() =>
    db.select().from(aiChapters).where(eq(aiChapters.courseId, courseId)).orderBy(asc(aiChapters.orderIndex))
  );
}

function requireChapter(chapters: AiChapter[], outlineId: string): AiChapter {
  const chapter = chapters.find((c) => c.outlineId === outlineId);
  if (!chapter) throw new CourseCreatorNotFoundError("Chapter not found in this course");
  return chapter;
}

/**
 * A chapter stuck in generating_content past the timeout belongs to a crashed
 * worker. Release it: chapters that already have content go back to awaiting
 * their quiz, the rest become failed and can be retried.
 */
async function recoverStaleGenerations(course: AiCourse, chapters: AiChapter[]): Promise<boolean> {
  const stale = chapters.filter((c) => c.status === "generating_content" && isStaleGeneration(c.lastGenerationStartedAt));
  if (stale.length === 0) return false;

  const message = "Generation was interrupted. Please retry.";
  await db.transaction(async (tx) => {
    for (const chapter of stale) {
      await tx
        .update(aiChapters)
        .set({ status: chapter.contentSections ? "awaiting_quiz" : "failed", lastGenerationError: message })
        .where(and(eq(aiChapters.id, chapter.id), eq(aiChapters.status, "generating_content")));
    }
    const anyFailed = stale.some((c) => !c.contentSections);
    if (anyFailed) {
      await tx
        .update(aiCourses)
        .set({ status: "failed", lastError: message, updatedAt: new Date() })
        .where(eq(aiCourses.id, course.id));
    }
  });
  return true;
}

// ---------------------------------------------------------------- reads

export async function listAiCourses(): Promise<CourseSummary[]> {
  const user = await requireUser();
  const courses = await withDbRetry(() =>
    db.select().from(aiCourses).where(eq(aiCourses.userId, user.id)).orderBy(desc(aiCourses.updatedAt))
  );
  if (courses.length === 0) return [];

  const chapterRows = await withDbRetry(() =>
    db
      .select({ courseId: aiChapters.courseId, status: aiChapters.status })
      .from(aiChapters)
      .where(inArray(aiChapters.courseId, courses.map((c) => c.id)))
  );
  const byCourse = new Map<string, { status: AiChapterStatus }[]>();
  for (const row of chapterRows) byCourse.set(row.courseId, [...(byCourse.get(row.courseId) ?? []), row]);

  return courses.map((c) => ({
    id: c.id,
    topic: c.topic,
    title: c.title,
    difficulty: c.difficulty,
    status: c.status,
    estimatedTotalMinutes: c.estimatedTotalMinutes,
    updatedAt: c.updatedAt,
    progress: computeProgress(byCourse.get(c.id) ?? []),
  }));
}

export async function getAiCourse(courseId: string): Promise<CourseView> {
  const user = await requireUser();
  let course = await getOwnedCourse(user.id, courseId);
  let chapters = await loadChapters(course.id);

  // Self-heal on read so a learner is never stuck staring at a dead "generating" chapter.
  if (await recoverStaleGenerations(course, chapters)) {
    course = await getOwnedCourse(user.id, courseId);
    chapters = await loadChapters(course.id);
  }

  const awaitingIds = chapters.filter((c) => c.status === "awaiting_quiz").map((c) => c.id);
  const quizByChapter = new Map<string, { id: string; version: number; questions: StoredQuizQuestion[] }>();
  const attemptsByQuiz = new Map<string, number[]>();

  if (awaitingIds.length > 0) {
    const quizzes = await withDbRetry(() =>
      db
        .select()
        .from(aiQuizzes)
        .where(inArray(aiQuizzes.chapterId, awaitingIds))
        .orderBy(desc(aiQuizzes.version))
    );
    for (const quiz of quizzes) {
      if (!quizByChapter.has(quiz.chapterId)) quizByChapter.set(quiz.chapterId, quiz);
    }

    const quizIds = [...quizByChapter.values()].map((q) => q.id);
    if (quizIds.length > 0) {
      const attempts = await withDbRetry(() =>
        db
          .select({ quizId: aiQuizAttempts.quizId, score: aiQuizAttempts.score })
          .from(aiQuizAttempts)
          .where(and(inArray(aiQuizAttempts.quizId, quizIds), eq(aiQuizAttempts.userId, user.id)))
          .orderBy(asc(aiQuizAttempts.attemptedAt))
      );
      for (const a of attempts) attemptsByQuiz.set(a.quizId, [...(attemptsByQuiz.get(a.quizId) ?? []), a.score]);
    }
  }

  const chapterViews: ChapterView[] = chapters.map((c) => {
    const quiz = quizByChapter.get(c.id);
    const scores = quiz ? (attemptsByQuiz.get(quiz.id) ?? []) : [];
    return {
      outlineId: c.outlineId,
      orderIndex: c.orderIndex,
      title: c.title,
      description: c.description,
      summary: c.summary,
      estimatedMinutes: c.estimatedMinutes,
      status: c.status,
      generationAttempts: c.generationAttempts,
      regenerationCount: c.regenerationCount,
      lastGenerationError: c.lastGenerationError,
      sections: c.contentSections,
      quiz: quiz
        ? {
            version: quiz.version,
            // Explicit allowlist: correctAnswer and explanation are never copied out.
            questions: quiz.questions.map((q, index) => ({ index, question: q.question, options: q.options })),
            attempts: scores.length,
            lastScore: scores.length ? scores[scores.length - 1] : null,
          }
        : null,
    };
  });

  return {
    id: course.id,
    topic: course.topic,
    title: course.title,
    difficulty: course.difficulty,
    status: course.status,
    estimatedTotalMinutes: course.estimatedTotalMinutes,
    currentChapterIndex: course.currentChapterIndex,
    lastError: course.lastError,
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
    chapters: chapterViews,
    progress: computeProgress(chapters),
  };
}

// ---------------------------------------------------------------- outline / TOC

/** Throws if the learner has created too many courses in the last hour (checked before the LLM call). */
export async function assertWithinOutlineRateLimit(): Promise<string> {
  const user = await requireUser();
  const since = new Date(Date.now() - 60 * 60_000);
  const rows = await withDbRetry(() =>
    db
      .select({ id: aiCourses.id })
      .from(aiCourses)
      .where(and(eq(aiCourses.userId, user.id), gt(aiCourses.createdAt, since)))
      .limit(OUTLINES_PER_HOUR)
  );
  if (rows.length >= OUTLINES_PER_HOUR) throw new CourseCreatorRateLimitError();
  return user.id;
}

export async function insertCourseFromOutline(
  userId: string,
  topic: string,
  difficulty: CourseDifficulty,
  outline: OutlineOutput
): Promise<string> {
  return db.transaction(async (tx) => {
    const [course] = await tx
      .insert(aiCourses)
      .values({
        userId,
        topic,
        title: outline.courseTitle,
        difficulty,
        status: "toc_review",
        estimatedTotalMinutes: outline.estimatedTotalMinutes,
      })
      .returning({ id: aiCourses.id });

    await tx.insert(aiChapters).values(
      outline.subtopics.map((s, index) => ({
        courseId: course.id,
        outlineId: `st_${index + 1}`,
        orderIndex: index,
        title: s.title,
        description: s.description,
        estimatedMinutes: s.estimatedMinutes,
      }))
    );
    return course.id;
  });
}

export async function updateToc(courseId: string, input: TocInput): Promise<void> {
  const user = await requireUser();
  const course = await getOwnedCourse(user.id, courseId);
  if (course.status !== "toc_review") {
    throw new CourseCreatorConflictError("The outline can only be edited before the course starts");
  }

  await db.transaction(async (tx) => {
    // Re-check inside the transaction so a concurrent "start" cannot slip between check and write.
    const updated = await tx
      .update(aiCourses)
      .set({
        title: input.courseTitle ?? course.title,
        estimatedTotalMinutes: input.subtopics.reduce((sum, s) => sum + s.estimatedMinutes, 0),
        updatedAt: new Date(),
      })
      .where(and(eq(aiCourses.id, course.id), eq(aiCourses.status, "toc_review")))
      .returning({ id: aiCourses.id });
    if (updated.length === 0) {
      throw new CourseCreatorConflictError("The outline can only be edited before the course starts");
    }

    await tx.delete(aiChapters).where(eq(aiChapters.courseId, course.id));
    await tx.insert(aiChapters).values(
      input.subtopics.map((s, index) => ({
        courseId: course.id,
        outlineId: `st_${index + 1}`, // ids are server-assigned, never client-supplied
        orderIndex: index,
        title: s.title,
        description: s.description,
        estimatedMinutes: s.estimatedMinutes,
      }))
    );
  });
}

export async function deleteAiCourse(courseId: string): Promise<void> {
  const user = await requireUser();
  const course = await getOwnedCourse(user.id, courseId);
  const chapters = await loadChapters(course.id);
  await recoverStaleGenerations(course, chapters);

  const fresh = await loadChapters(course.id);
  if (fresh.some((c) => c.status === "generating_content")) {
    throw new CourseCreatorConflictError("A chapter is being generated. Try again in a few seconds");
  }
  await db.delete(aiCourses).where(and(eq(aiCourses.id, course.id), eq(aiCourses.userId, user.id)));
}

// ---------------------------------------------------------------- lifecycle

export async function pauseCourse(courseId: string): Promise<void> {
  const user = await requireUser();
  const course = await getOwnedCourse(user.id, courseId);
  const updated = await db
    .update(aiCourses)
    .set({ status: "paused", updatedAt: new Date() })
    .where(and(eq(aiCourses.id, course.id), eq(aiCourses.status, "in_progress")))
    .returning({ id: aiCourses.id });
  if (updated.length === 0) throw new CourseCreatorConflictError("Only a course in progress can be paused");
}

export async function resumeCourse(courseId: string): Promise<void> {
  const user = await requireUser();
  const course = await getOwnedCourse(user.id, courseId);
  const updated = await db
    .update(aiCourses)
    .set({ status: "in_progress", lastError: null, updatedAt: new Date() })
    .where(and(eq(aiCourses.id, course.id), inArray(aiCourses.status, ["paused", "failed"])))
    .returning({ id: aiCourses.id });
  if (updated.length === 0) throw new CourseCreatorConflictError("Only a paused or failed course can be resumed");
}

export async function skipChapter(courseId: string, outlineId: string): Promise<void> {
  const user = await requireUser();
  let course = await getOwnedCourse(user.id, courseId);
  let chapters = await loadChapters(course.id);
  if (await recoverStaleGenerations(course, chapters)) {
    course = await getOwnedCourse(user.id, courseId);
    chapters = await loadChapters(course.id);
  }

  const chapter = requireChapter(chapters, outlineId);
  assertCanSkip(course.status, chapter);

  await db.transaction(async (tx) => {
    const updated = await tx
      .update(aiChapters)
      .set({ status: "skipped", lastGenerationError: null, completedAt: new Date() })
      .where(
        and(
          eq(aiChapters.id, chapter.id),
          inArray(aiChapters.status, ["pending", "failed", "awaiting_quiz"])
        )
      )
      .returning({ id: aiChapters.id });
    if (updated.length === 0) throw new CourseCreatorConflictError("This chapter can no longer be skipped");

    const next = chapters.map((c) => (c.id === chapter.id ? { ...c, status: "skipped" as const } : c));
    const status = deriveCourseStatus(next, course.status);
    await tx
      .update(aiCourses)
      .set({ status, lastError: status === "complete" ? null : course.lastError, updatedAt: new Date() })
      .where(eq(aiCourses.id, course.id));
  });
}

// ---------------------------------------------------------------- generation

/**
 * Validate a generate / retry / regenerate request and atomically claim the
 * chapter (flip it to generating_content). Throws a typed error for anything
 * the state machine forbids. On success the caller owns the chapter and MUST
 * finish with completeGeneration() or failGeneration().
 */
export async function claimGeneration(
  courseId: string,
  mode: GenerationMode,
  targetOutlineId?: string
): Promise<ClaimResult> {
  const user = await requireUser();
  let course = await getOwnedCourse(user.id, courseId);
  let chapters = await loadChapters(course.id);

  if (await recoverStaleGenerations(course, chapters)) {
    course = await getOwnedCourse(user.id, courseId);
    chapters = await loadChapters(course.id);
  }

  const plan = planGeneration({
    courseStatus: course.status,
    chapters: chapters.map(toChapterState),
    mode,
    targetOutlineId,
  });

  if (plan.kind === "done") {
    const status = deriveCourseStatus(chapters, course.status);
    if (status !== course.status) {
      await db.update(aiCourses).set({ status, lastError: null, updatedAt: new Date() }).where(eq(aiCourses.id, course.id));
    }
    return { kind: "done" };
  }

  const target = requireChapter(chapters, plan.chapter.outlineId);
  const now = new Date();

  let claimed: AiChapter | undefined;
  try {
    claimed = await db.transaction(async (tx) => {
      // The claim is a single conditional UPDATE: of two racing requests, exactly one matches the
      // WHERE clause. The partial unique index backstops "one generating chapter per course".
      const [row] = await tx
        .update(aiChapters)
        .set({
          status: "generating_content",
          generationAttempts: plan.resetAttempts ? 1 : sql`${aiChapters.generationAttempts} + 1`,
          lastGenerationStartedAt: now,
          lastGenerationError: null,
        })
        .where(and(eq(aiChapters.id, target.id), inArray(aiChapters.status, plan.claimableFrom)))
        .returning();
      if (!row) return undefined;

      await tx
        .update(aiCourses)
        .set({
          status: course.status === "paused" ? "paused" : "in_progress",
          lastError: null,
          updatedAt: now,
        })
        .where(eq(aiCourses.id, course.id));
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new CourseCreatorConflictError("A chapter is already being generated");
    throw error;
  }
  if (!claimed) throw new CourseCreatorConflictError("This chapter was just picked up by another request");

  const ordered = byOrder(chapters);
  // Context: one-sentence summaries of earlier chapters. A skipped chapter contributes a synthetic
  // summary from its title and description so later chapters keep a coherent thread.
  const completedSummaries = ordered
    .filter((c) => c.orderIndex < target.orderIndex)
    .flatMap((c) => {
      if (c.status === "complete" && c.summary) return [c.summary];
      if (c.status === "skipped") return [`${c.title}: ${c.description}`];
      return [];
    });

  return {
    kind: "claimed",
    claim: {
      course,
      chapter: claimed,
      isRegeneration: plan.isRegeneration,
      previousStatus: target.status,
      hadContent: Boolean(target.contentSections),
      toc: ordered.map(toSubtopic),
      completedSummaries,
      current: toSubtopic(target),
    },
  };
}

/** Persist a finished chapter + its quiz as one checkpoint and unlock the quiz. */
export async function completeGeneration(
  claim: GenerationClaim,
  content: ContentOutput,
  questions: QuizQuestionOutput[]
): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(aiChapters)
      .set({
        contentSections: content.sections as ContentSection[],
        summary: content.summary,
        estimatedMinutes: content.estimatedReadMinutes,
        status: "awaiting_quiz",
        completedAt: null,
        lastGenerationError: null,
        regenerationCount: claim.isRegeneration
          ? sql`${aiChapters.regenerationCount} + 1`
          : aiChapters.regenerationCount,
      })
      .where(and(eq(aiChapters.id, claim.chapter.id), eq(aiChapters.status, "generating_content")))
      .returning({ id: aiChapters.id });
    if (!updated) {
      // The course was deleted or the claim was recovered as stale while the model was working.
      throw new CourseCreatorConflictError("This chapter is no longer being generated");
    }

    const [latest] = await tx
      .select({ version: aiQuizzes.version })
      .from(aiQuizzes)
      .where(eq(aiQuizzes.chapterId, claim.chapter.id))
      .orderBy(desc(aiQuizzes.version))
      .limit(1);

    await tx.insert(aiQuizzes).values({
      chapterId: claim.chapter.id,
      version: (latest?.version ?? 0) + 1,
      questions: questions satisfies StoredQuizQuestion[],
    });

    await tx
      .update(aiCourses)
      .set({
        currentChapterIndex: claim.chapter.orderIndex,
        lastError: null,
        updatedAt: now,
        // A pause requested mid-generation stays paused; anything else is now in progress.
        status: sql`CASE WHEN ${aiCourses.status} = 'paused' THEN 'paused' ELSE 'in_progress' END`,
      })
      .where(eq(aiCourses.id, claim.course.id));
  });
}

/** Release a claimed chapter after an error. A failed regeneration keeps the existing chapter intact. */
export async function failGeneration(claim: GenerationClaim, message: string): Promise<void> {
  await db.transaction(async (tx) => {
    if (claim.isRegeneration && claim.hadContent) {
      await tx
        .update(aiChapters)
        .set({ status: claim.previousStatus, lastGenerationError: message })
        .where(and(eq(aiChapters.id, claim.chapter.id), eq(aiChapters.status, "generating_content")));
      return;
    }

    const updated = await tx
      .update(aiChapters)
      .set({ status: "failed", lastGenerationError: message })
      .where(and(eq(aiChapters.id, claim.chapter.id), eq(aiChapters.status, "generating_content")))
      .returning({ id: aiChapters.id });
    if (updated.length === 0) return;

    await tx
      .update(aiCourses)
      .set({ status: "failed", lastError: message, updatedAt: new Date() })
      .where(eq(aiCourses.id, claim.course.id));
  });
}

// ---------------------------------------------------------------- quiz

export async function submitQuiz(
  courseId: string,
  outlineId: string,
  input: QuizSubmitInput
): Promise<QuizSubmissionResult> {
  const user = await requireUser();
  const course = await getOwnedCourse(user.id, courseId);
  const chapters = await loadChapters(course.id);
  const chapter = requireChapter(chapters, outlineId);

  if (chapter.status !== "awaiting_quiz") {
    throw new CourseCreatorConflictError("This chapter has no quiz waiting to be taken");
  }

  const [quiz] = await withDbRetry(() =>
    db.select().from(aiQuizzes).where(eq(aiQuizzes.chapterId, chapter.id)).orderBy(desc(aiQuizzes.version)).limit(1)
  );
  if (!quiz) throw new CourseCreatorConflictError("No quiz has been generated for this chapter");

  const scored = scoreQuiz(quiz.questions, input.answers);

  return db.transaction(async (tx) => {
    await tx.insert(aiQuizAttempts).values({
      quizId: quiz.id,
      userId: user.id,
      answers: input.answers
        .slice()
        .sort((a, b) => a.questionIndex - b.questionIndex),
      score: scored.score,
      passed: scored.passed,
    });

    let chapterStatus: AiChapterStatus = "awaiting_quiz";
    let courseStatus = course.status;

    if (scored.passed) {
      // Conditional update: a double-submit (or a skip racing the submit) cannot complete a chapter twice.
      const completed = await tx
        .update(aiChapters)
        .set({ status: "complete", completedAt: new Date() })
        .where(and(eq(aiChapters.id, chapter.id), eq(aiChapters.status, "awaiting_quiz")))
        .returning({ id: aiChapters.id });
      if (completed.length === 0) throw new CourseCreatorConflictError("This chapter was already completed or skipped");

      chapterStatus = "complete";
      const next = chapters.map((c) => (c.id === chapter.id ? { ...c, status: "complete" as const } : c));
      courseStatus = deriveCourseStatus(next, course.status);
      await tx
        .update(aiCourses)
        .set({
          status: courseStatus,
          currentChapterIndex: Math.max(course.currentChapterIndex, chapter.orderIndex),
          lastError: courseStatus === "complete" ? null : course.lastError,
          updatedAt: new Date(),
        })
        .where(eq(aiCourses.id, course.id));
    } else {
      await tx.update(aiCourses).set({ updatedAt: new Date() }).where(eq(aiCourses.id, course.id));
    }

    const attempts = await tx
      .select({ id: aiQuizAttempts.id })
      .from(aiQuizAttempts)
      .where(and(eq(aiQuizAttempts.quizId, quiz.id), eq(aiQuizAttempts.userId, user.id)));

    return {
      score: scored.score,
      passed: scored.passed,
      correctCount: scored.correctCount,
      totalQuestions: scored.total,
      attemptsCount: attempts.length,
      results: scored.results,
      chapterStatus,
      courseStatus,
    };
  });
}
