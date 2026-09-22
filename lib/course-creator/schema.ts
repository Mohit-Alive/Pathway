import { z } from "zod";

/** Minimum quiz score (percent) required to complete a chapter. */
export const QUIZ_PASS_MARK = 60;
/** How many times a learner may regenerate one chapter. */
export const MAX_REGENERATIONS = 3;
/** Automatic + manual attempts before a chapter must be skipped or retried by hand. */
export const MAX_GENERATION_ATTEMPTS = 3;
/** A generation normally takes 5-30s; a chapter "generating" longer than this is a crashed worker. */
export const STALE_GENERATION_MINUTES = 5;
export const MAX_CHAPTERS = 10;

export const DifficultySchema = z.enum(["beginner", "intermediate", "advanced"]);

export const CalloutStyleSchema = z.enum(["insight", "warning", "tip"]);

// ---- Stage 1: outline ------------------------------------------------------

export const OutlineSubtopicSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(3).max(255),
  description: z.string().min(5).max(500),
  estimatedMinutes: z.number().int().min(1).max(180),
});

export const OutlineOutputSchema = z.object({
  courseTitle: z.string().min(3).max(500),
  estimatedTotalMinutes: z.number().int().min(1).max(2000),
  subtopics: z.array(OutlineSubtopicSchema).min(1).max(30),
});

// ---- Stage 2: content ------------------------------------------------------

export const ContentSectionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    title: z.string().max(160).optional(),
    markdown: z.string().min(1),
  }),
  z.object({
    type: z.literal("callout"),
    style: CalloutStyleSchema,
    title: z.string().max(160).optional(),
    markdown: z.string().min(1),
  }),
  z.object({
    type: z.literal("mermaid"),
    title: z.string().max(160).optional(),
    code: z.string().min(5).max(4000),
  }),
]);

export const ContentOutputSchema = z.object({
  subtopicId: z.string(),
  subtopicTitle: z.string(),
  estimatedReadMinutes: z.number().int().min(1).max(90),
  sections: z.array(ContentSectionSchema).min(1).max(20),
  summary: z.string().min(10).max(400),
});

// ---- Stage 3: quiz ---------------------------------------------------------

export const QuizQuestionSchema = z
  .object({
    question: z.string().min(5).max(500),
    options: z.array(z.string().min(1).max(220)).length(4),
    correctAnswer: z.string().min(1),
    explanation: z.string().min(5).max(500),
  })
  .refine((q) => q.options.includes(q.correctAnswer), {
    message: "correctAnswer must be one of the options",
  });

// ---- API request bodies ----------------------------------------------------

export const CreateOutlineInputSchema = z.object({
  topic: z.string().trim().min(3, "Topic is too short").max(200, "Topic is too long"),
  difficulty: DifficultySchema,
});

export const TocInputSchema = z.object({
  courseTitle: z.string().trim().min(3).max(150).optional(),
  subtopics: z
    .array(
      z.object({
        title: z.string().trim().min(3).max(255),
        description: z.string().trim().min(5).max(500),
        estimatedMinutes: z.number().int().min(1).max(180),
      })
    )
    .min(1, "A course needs at least one chapter")
    .max(MAX_CHAPTERS, `A course can have at most ${MAX_CHAPTERS} chapters`),
});

export const QuizSubmitInputSchema = z.object({
  answers: z
    .array(
      z.object({
        questionIndex: z.number().int().min(0).max(20),
        selected: z.string().min(1).max(220),
      })
    )
    .min(1)
    .max(20),
});

export type Difficulty = z.infer<typeof DifficultySchema>;
export type OutlineSubtopic = z.infer<typeof OutlineSubtopicSchema>;
export type OutlineOutput = z.infer<typeof OutlineOutputSchema>;
export type ContentOutput = z.infer<typeof ContentOutputSchema>;
export type QuizQuestionOutput = z.infer<typeof QuizQuestionSchema>;
export type TocInput = z.infer<typeof TocInputSchema>;
export type QuizSubmitInput = z.infer<typeof QuizSubmitInputSchema>;
