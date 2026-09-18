CREATE TABLE "ai_chapters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"outline_id" text NOT NULL,
	"order_index" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"summary" text,
	"content_sections" jsonb,
	"estimated_minutes" integer DEFAULT 25 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"generation_attempts" integer DEFAULT 0 NOT NULL,
	"regeneration_count" integer DEFAULT 0 NOT NULL,
	"last_generation_started_at" timestamp,
	"last_generation_error" text,
	"completed_at" timestamp,
	CONSTRAINT "ai_chapters_course_order_unique" UNIQUE("course_id","order_index"),
	CONSTRAINT "ai_chapters_course_outline_unique" UNIQUE("course_id","outline_id")
);
--> statement-breakpoint
CREATE TABLE "ai_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"topic" text NOT NULL,
	"title" text NOT NULL,
	"difficulty" text NOT NULL,
	"status" text DEFAULT 'toc_review' NOT NULL,
	"estimated_total_minutes" integer NOT NULL,
	"current_chapter_index" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_quiz_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"answers" jsonb NOT NULL,
	"score" integer NOT NULL,
	"passed" boolean NOT NULL,
	"attempted_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_quizzes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chapter_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"questions" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ai_quizzes_chapter_version_unique" UNIQUE("chapter_id","version")
);
--> statement-breakpoint
ALTER TABLE "ai_chapters" ADD CONSTRAINT "ai_chapters_course_id_ai_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."ai_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_courses" ADD CONSTRAINT "ai_courses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_quiz_attempts" ADD CONSTRAINT "ai_quiz_attempts_quiz_id_ai_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."ai_quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_quiz_attempts" ADD CONSTRAINT "ai_quiz_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_quizzes" ADD CONSTRAINT "ai_quizzes_chapter_id_ai_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."ai_chapters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_courses_user_updated_idx" ON "ai_courses" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "ai_quiz_attempts_quiz_idx" ON "ai_quiz_attempts" USING btree ("quiz_id");