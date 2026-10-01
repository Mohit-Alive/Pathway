import "server-only";
import {
  assertWithinOutlineRateLimit,
  completeGeneration,
  failGeneration,
  insertCourseFromOutline,
  type GenerationClaim,
} from "@/lib/dal/course-creator";
import { CourseCreatorAIError, generateContent, generateOutline, generateQuiz } from "./ai";
import type { Difficulty } from "./schema";

/**
 * Glue between the model agents (./ai) and the DAL.
 *
 * One generation "step" is exactly one chapter: content agent, then quiz agent,
 * then a single checkpoint write. Nothing is persisted until both succeed, so a
 * crash can never leave a chapter with content but no quiz.
 */

export type GenerationEvent =
  | { type: "chapter.start"; outlineId: string; title: string; isRegeneration: boolean }
  | { type: "content.ready"; outlineId: string; sections: number }
  | { type: "quiz.ready"; outlineId: string; questions: number }
  | { type: "chapter.complete"; outlineId: string }
  | { type: "course.complete" }
  | { type: "generation.error"; outlineId?: string; message: string };

export type EmitEvent = (event: GenerationEvent) => void;

/** Stage 1: rate-limit check, outline agent, then persist the draft course for TOC review. */
export async function createCourseOutline(topic: string, difficulty: Difficulty): Promise<string> {
  const userId = await assertWithinOutlineRateLimit();
  const { outline } = await generateOutline(topic, difficulty);
  return insertCourseFromOutline(userId, topic, difficulty, outline);
}

/**
 * Stages 2 and 3 for an already-claimed chapter. Never throws: failures are
 * recorded on the chapter (so it can be retried) and surfaced as an event.
 */
export async function runClaimedGeneration(claim: GenerationClaim, emit: EmitEvent): Promise<void> {
  const { chapter, course } = claim;
  const outlineId = chapter.outlineId;

  try {
    emit({ type: "chapter.start", outlineId, title: chapter.title, isRegeneration: claim.isRegeneration });

    const { content } = await generateContent({
      topic: course.topic,
      courseTitle: course.title,
      difficulty: course.difficulty,
      toc: claim.toc,
      completedSummaries: claim.completedSummaries,
      current: claim.current,
    });
    emit({ type: "content.ready", outlineId, sections: content.sections.length });

    const { questions } = await generateQuiz({
      chapterTitle: content.subtopicTitle,
      chapterSummary: content.summary,
      content,
      difficulty: course.difficulty,
    });
    emit({ type: "quiz.ready", outlineId, questions: questions.length });

    await completeGeneration(claim, content, questions);
    emit({ type: "chapter.complete", outlineId });
  } catch (error) {
    const message =
      error instanceof CourseCreatorAIError ? error.message : "Generation failed. Please retry.";
    console.error(`[course-creator] chapter generation failed course=${course.id} chapter=${outlineId}:`, error);

    try {
      await failGeneration(claim, message);
    } catch (releaseError) {
      // If even this fails, the stale-generation sweep releases the chapter after 5 minutes.
      console.error("[course-creator] could not release failed chapter:", releaseError);
    }
    emit({ type: "generation.error", outlineId, message });
  }
}
