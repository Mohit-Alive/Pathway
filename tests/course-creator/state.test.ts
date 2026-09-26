import { describe, expect, it } from "vitest";
import {
  assertCanSkip,
  deriveCourseStatus,
  isStaleGeneration,
  nextActionableChapter,
  planGeneration,
  scoreQuiz,
  type ChapterState,
} from "../../lib/course-creator/state";
import {
  CourseCreatorConflictError,
  CourseCreatorValidationError,
} from "../../lib/course-creator/errors";
import type { StoredQuizQuestion } from "../../lib/db/schema/ai-courses";

const ch = (n: number, status: ChapterState["status"], over: Partial<ChapterState> = {}): ChapterState => ({
  outlineId: `st_${n}`,
  orderIndex: n - 1,
  status,
  generationAttempts: 0,
  regenerationCount: 0,
  ...over,
});

describe("nextActionableChapter", () => {
  it("returns the first pending or failed chapter in order, regardless of array order", () => {
    const chapters = [ch(3, "pending"), ch(1, "complete"), ch(2, "failed")];
    expect(nextActionableChapter(chapters)?.outlineId).toBe("st_2");
  });
  it("returns undefined when nothing is left", () => {
    expect(nextActionableChapter([ch(1, "complete"), ch(2, "skipped")])).toBeUndefined();
  });
});

describe("isStaleGeneration", () => {
  const now = new Date("2026-10-01T12:00:00Z");
  it("is stale after 5 minutes, fresh before", () => {
    expect(isStaleGeneration(new Date("2026-10-01T11:54:00Z"), now)).toBe(true);
    expect(isStaleGeneration(new Date("2026-10-01T11:57:00Z"), now)).toBe(false);
  });
  it("treats a missing start time as stale", () => {
    expect(isStaleGeneration(null, now)).toBe(true);
  });
});

describe("deriveCourseStatus", () => {
  it("is complete when every chapter is complete or skipped", () => {
    expect(deriveCourseStatus([ch(1, "complete"), ch(2, "skipped")], "in_progress")).toBe("complete");
  });
  it("stays paused while chapters remain", () => {
    expect(deriveCourseStatus([ch(1, "complete"), ch(2, "pending")], "paused")).toBe("paused");
  });
  it("is failed only when failures remain and nothing is pending", () => {
    expect(deriveCourseStatus([ch(1, "complete"), ch(2, "failed")], "in_progress")).toBe("failed");
    expect(deriveCourseStatus([ch(1, "failed"), ch(2, "pending")], "in_progress")).toBe("in_progress");
  });
  it("a finished course completes even if it was paused", () => {
    expect(deriveCourseStatus([ch(1, "complete")], "paused")).toBe("complete");
  });
});

describe("planGeneration: next", () => {
  it("picks the next pending chapter after completed ones", () => {
    const plan = planGeneration({
      courseStatus: "in_progress",
      mode: "next",
      chapters: [ch(1, "complete"), ch(2, "pending"), ch(3, "pending")],
    });
    expect(plan.kind === "generate" && plan.chapter.outlineId).toBe("st_2");
  });

  it("can start straight from toc_review", () => {
    const plan = planGeneration({ courseStatus: "toc_review", mode: "next", chapters: [ch(1, "pending")] });
    expect(plan.kind).toBe("generate");
  });

  it("is done for a complete course or when no chapters are left", () => {
    expect(planGeneration({ courseStatus: "complete", mode: "next", chapters: [ch(1, "complete")] }).kind).toBe("done");
    expect(planGeneration({ courseStatus: "in_progress", mode: "next", chapters: [ch(1, "skipped")] }).kind).toBe("done");
  });

  it.each([
    ["paused", "paused", [ch(1, "pending")]],
    ["a chapter already generating", "in_progress", [ch(1, "generating_content"), ch(2, "pending")]],
    ["an unpassed quiz", "in_progress", [ch(1, "awaiting_quiz"), ch(2, "pending")]],
    ["an exhausted retry budget", "in_progress", [ch(1, "failed", { generationAttempts: 3 })]],
  ] as const)("refuses when %s", (_name, courseStatus, chapters) => {
    expect(() => planGeneration({ courseStatus, mode: "next", chapters: [...chapters] })).toThrow(
      CourseCreatorConflictError
    );
  });

  it("automatically retries a failed chapter that still has attempts left", () => {
    const plan = planGeneration({
      courseStatus: "failed",
      mode: "next",
      chapters: [ch(1, "complete"), ch(2, "failed", { generationAttempts: 2 })],
    });
    expect(plan.kind === "generate" && plan.chapter.outlineId).toBe("st_2");
  });
});

describe("planGeneration: retry", () => {
  it("resets the attempt budget for a failed chapter", () => {
    const plan = planGeneration({
      courseStatus: "failed",
      mode: "retry",
      targetOutlineId: "st_1",
      chapters: [ch(1, "failed", { generationAttempts: 3 })],
    });
    expect(plan.kind === "generate" && plan.resetAttempts).toBe(true);
  });
  it("rejects non-failed chapters, unknown ids and busy courses", () => {
    const base = { courseStatus: "in_progress", mode: "retry" } as const;
    expect(() => planGeneration({ ...base, targetOutlineId: "st_1", chapters: [ch(1, "pending")] })).toThrow(/failed/);
    expect(() => planGeneration({ ...base, targetOutlineId: "nope", chapters: [ch(1, "failed")] })).toThrow(/not found/);
    expect(() =>
      planGeneration({ ...base, targetOutlineId: "st_1", chapters: [ch(1, "failed"), ch(2, "awaiting_quiz")] })
    ).toThrow(/Finish the current chapter/);
  });
});

describe("planGeneration: regenerate", () => {
  it("allows awaiting_quiz and complete chapters and flags regeneration", () => {
    for (const status of ["awaiting_quiz", "complete"] as const) {
      const plan = planGeneration({
        courseStatus: "in_progress",
        mode: "regenerate",
        targetOutlineId: "st_1",
        chapters: [ch(1, status)],
      });
      expect(plan.kind === "generate" && plan.isRegeneration).toBe(true);
    }
  });
  it("enforces the regeneration cap and refuses unwritten or busy states", () => {
    const base = { courseStatus: "in_progress", mode: "regenerate", targetOutlineId: "st_1" } as const;
    expect(() => planGeneration({ ...base, chapters: [ch(1, "complete", { regenerationCount: 3 })] })).toThrow(/limit/);
    expect(() => planGeneration({ ...base, chapters: [ch(1, "pending")] })).toThrow(/already been written/);
    expect(() => planGeneration({ ...base, chapters: [ch(1, "complete"), ch(2, "generating_content")] })).toThrow(
      /being generated/
    );
  });
});

describe("assertCanSkip", () => {
  it("allows skipping pending, failed and awaiting_quiz chapters in an active course", () => {
    for (const status of ["pending", "failed", "awaiting_quiz"] as const) {
      expect(() => assertCanSkip("in_progress", { status })).not.toThrow();
    }
  });
  it("refuses in review/paused courses and for complete, skipped or generating chapters", () => {
    expect(() => assertCanSkip("toc_review", { status: "pending" })).toThrow(/Start the course/);
    expect(() => assertCanSkip("paused", { status: "pending" })).toThrow(/Resume/);
    for (const status of ["complete", "skipped", "generating_content"] as const) {
      expect(() => assertCanSkip("in_progress", { status })).toThrow(CourseCreatorConflictError);
    }
  });
});

describe("scoreQuiz", () => {
  const questions: StoredQuizQuestion[] = [0, 1, 2, 3].map((i) => ({
    question: `Question ${i}?`,
    options: [`a${i}`, `b${i}`, `c${i}`, `d${i}`],
    correctAnswer: `b${i}`,
    explanation: `Because b${i}.`,
  }));
  const answer = (picks: string[]) => picks.map((selected, questionIndex) => ({ questionIndex, selected }));

  it("scores 100% and reveals answers when everything is right", () => {
    const result = scoreQuiz(questions, answer(["b0", "b1", "b2", "b3"]));
    expect(result).toMatchObject({ score: 100, passed: true, correctCount: 4, total: 4 });
    expect(result.results[0]).toMatchObject({ isCorrect: true, correctAnswer: "b0", explanation: "Because b0." });
  });

  it("passes at exactly 60%+ (3 of 4 = 75%) and fails below it (2 of 4 = 50%)", () => {
    expect(scoreQuiz(questions, answer(["b0", "b1", "b2", "a3"])).passed).toBe(true);
    expect(scoreQuiz(questions, answer(["b0", "b1", "a2", "a3"])).passed).toBe(false);
  });

  it("does not leak the key or explanations on a failed attempt", () => {
    const result = scoreQuiz(questions, answer(["a0", "a1", "a2", "a3"]));
    expect(result.passed).toBe(false);
    for (const r of result.results) {
      expect(r.correctAnswer).toBeNull();
      expect(r.explanation).toBeNull();
    }
  });

  it("rejects unknown, duplicate, off-menu and missing answers", () => {
    expect(() => scoreQuiz(questions, [{ questionIndex: 9, selected: "a0" }])).toThrow(CourseCreatorValidationError);
    expect(() =>
      scoreQuiz(questions, [
        { questionIndex: 0, selected: "a0" },
        { questionIndex: 0, selected: "b0" },
      ])
    ).toThrow(/twice/);
    expect(() => scoreQuiz(questions, answer(["zzz", "b1", "b2", "b3"]))).toThrow(/not one of its options/);
    expect(() => scoreQuiz(questions, answer(["b0", "b1"]))).toThrow(/Answer every question/);
  });
});
