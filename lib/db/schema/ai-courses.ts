import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  uuid,
  jsonb,
  unique,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users";

/**
 * AI Course Creator: learner-generated courses.
 *
 * Kept separate from the seeded `courses`/`chapters` tables on purpose: those
 * are a static, shared catalogue; these rows are private to one learner and
 * are written incrementally, one chapter at a time, as the generation engine
 * advances (see lib/course-creator/*).
 */

export type CourseDifficulty = "beginner" | "intermediate" | "advanced";

export type AiCourseStatus =
  | "toc_review"
  | "in_progress"
  | "paused"
  | "complete"
  | "failed";

export type AiChapterStatus =
  | "pending"
  | "generating_content"
  | "awaiting_quiz"
  | "complete"
  | "skipped"
  | "failed";

export type ContentSection =
  | { type: "text"; title?: string; markdown: string }
  | {
      type: "callout";
      style: "insight" | "warning" | "tip";
      title?: string;
      markdown: string;
    }
  | { type: "mermaid"; title?: string; code: string };

export interface StoredQuizQuestion {
  question: string;
  options: string[];
  /** Server-only: never selected into any client-facing DAL result. */
  correctAnswer: string;
  /** Server-only until the learner passes the quiz. */
  explanation: string;
}

export const aiCourses = pgTable(
  "ai_courses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    topic: text("topic").notNull(),
    title: text("title").notNull(),
    difficulty: text("difficulty").$type<CourseDifficulty>().notNull(),
    status: text("status").$type<AiCourseStatus>().default("toc_review").notNull(),
    estimatedTotalMinutes: integer("estimated_total_minutes").notNull(),
    currentChapterIndex: integer("current_chapter_index").default(0).notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [index("ai_courses_user_updated_idx").on(table.userId, table.updatedAt)]
);

export const aiChapters = pgTable(
  "ai_chapters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .references(() => aiCourses.id, { onDelete: "cascade" })
      .notNull(),
    // Stable public id within the course ("st_1"…), server-assigned.
    outlineId: text("outline_id").notNull(),
    orderIndex: integer("order_index").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    // One-sentence takeaway, rolled into the next chapter's context.
    summary: text("summary"),
    contentSections: jsonb("content_sections").$type<ContentSection[]>(),
    estimatedMinutes: integer("estimated_minutes").default(25).notNull(),
    status: text("status").$type<AiChapterStatus>().default("pending").notNull(),
    generationAttempts: integer("generation_attempts").default(0).notNull(),
    regenerationCount: integer("regeneration_count").default(0).notNull(),
    lastGenerationStartedAt: timestamp("last_generation_started_at", { mode: "date" }),
    lastGenerationError: text("last_generation_error"),
    completedAt: timestamp("completed_at", { mode: "date" }),
  },
  (table) => [
    unique("ai_chapters_course_order_unique").on(table.courseId, table.orderIndex),
    unique("ai_chapters_course_outline_unique").on(table.courseId, table.outlineId),
    // Database-level guarantee that a course never has two chapters generating
    // at once, even if two requests race past the application checks.
    uniqueIndex("ai_chapters_one_generating_per_course")
      .on(table.courseId)
      .where(sql`${table.status} = 'generating_content'`),
  ]
);

export const aiQuizzes = pgTable(
  "ai_quizzes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    chapterId: uuid("chapter_id")
      .references(() => aiChapters.id, { onDelete: "cascade" })
      .notNull(),
    // Regenerating a chapter writes a new version; the highest version is live.
    version: integer("version").default(1).notNull(),
    questions: jsonb("questions").$type<StoredQuizQuestion[]>().notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [unique("ai_quizzes_chapter_version_unique").on(table.chapterId, table.version)]
);

export const aiQuizAttempts = pgTable(
  "ai_quiz_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .references(() => aiQuizzes.id, { onDelete: "cascade" })
      .notNull(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    answers: jsonb("answers").$type<{ questionIndex: number; selected: string }[]>().notNull(),
    score: integer("score").notNull(), // percent, 0-100
    passed: boolean("passed").notNull(),
    attemptedAt: timestamp("attempted_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [index("ai_quiz_attempts_quiz_idx").on(table.quizId)]
);

export type AiCourse = typeof aiCourses.$inferSelect;
export type AiChapter = typeof aiChapters.$inferSelect;
export type AiQuiz = typeof aiQuizzes.$inferSelect;
export type AiQuizAttempt = typeof aiQuizAttempts.$inferSelect;
