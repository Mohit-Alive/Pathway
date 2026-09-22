import "server-only";
import Groq from "groq-sdk";
import {
  buildContentPrompt,
  buildOutlinePrompt,
  buildQuizPrompt,
  DIFFICULTY_GUIDANCE,
} from "./prompts";
import {
  contentAsText,
  contentWordCount,
  extractJson,
  isContentDetailedEnough,
  normalizeOutline,
  normalizeQuiz,
  parseContent,
} from "./normalize";
import type {
  ContentOutput,
  Difficulty,
  OutlineOutput,
  OutlineSubtopic,
  QuizQuestionOutput,
} from "./schema";

/**
 * The three agents (outline, chapter content, quiz). Ported from Zobique's
 * CourseCreatorAIService; same Groq models, JSON mode, model fallback and
 * "retry when the output is shallow or invalid" behaviour.
 *
 * When the model is unavailable this throws CourseCreatorAIError rather than
 * returning template text: learners must never be shown fake course content.
 */

export class CourseCreatorAIError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CourseCreatorAIError";
  }
}

const PRIMARY_MODEL = process.env.COURSE_CREATOR_MODEL || "openai/gpt-oss-120b";
const FALLBACK_MODEL = process.env.COURSE_CREATOR_FALLBACK_MODEL || "openai/gpt-oss-20b";
const MAX_TOKENS = Number(process.env.COURSE_CREATOR_MAX_TOKENS) || 8000;
const TIMEOUT_MS = Number(process.env.COURSE_CREATOR_TIMEOUT_MS) || 60_000;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

let client: Groq | null = null;
function getClient(): Groq {
  const apiKey = (process.env.GROQ_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new CourseCreatorAIError("AI service is not configured. Please contact support.");
  }
  client ??= new Groq({ apiKey, maxRetries: 0 }); // retries are handled below, per model
  return client;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelayMs(error: unknown, attempt: number): number {
  const header = (error as { headers?: Record<string, string> })?.headers?.["retry-after"];
  const seconds = header ? Number(header) : NaN;
  return Number.isFinite(seconds) ? Math.min(8000, seconds * 1000) : 2000 * (attempt + 1);
}

/**
 * One JSON-mode completion. Tries the primary model, then the fallback; each
 * model gets two attempts for rate limits / 5xx / timeouts / unparseable JSON.
 */
async function completeJson(
  prompt: string,
  temperature: number
): Promise<{ data: unknown; model: string }> {
  const groq = getClient();
  const models = [PRIMARY_MODEL, FALLBACK_MODEL].filter((m, i, all) => m && all.indexOf(m) === i);
  let lastError = "unknown";

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await groq.chat.completions.create(
          {
            model,
            messages: [
              {
                role: "system",
                content: "You are a precise assistant that replies with a single valid JSON object only.",
              },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            temperature,
            max_completion_tokens: MAX_TOKENS,
            ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" as const } : {}),
          },
          { timeout: TIMEOUT_MS }
        );

        const data = extractJson(response.choices[0]?.message?.content ?? "");
        if (data === null) {
          lastError = `${model}: unparseable JSON`;
          console.warn("[course-creator] unparseable JSON from", model);
          continue;
        }
        return { data, model };
      } catch (error) {
        const status = (error as { status?: number })?.status;
        const message = error instanceof Error ? error.message : String(error);
        lastError = `${model}: ${status ?? ""} ${message}`.trim();

        if (status && !RETRYABLE_STATUS.has(status)) {
          console.warn("[course-creator] non-retryable error, trying next model:", lastError);
          break; // e.g. 400/401/404 -> retrying this model cannot help
        }
        console.warn("[course-creator] LLM failure, will retry:", lastError);
        await sleep(retryDelayMs(error, attempt));
      }
    }
  }

  console.error("[course-creator] LLM exhausted all models:", lastError);
  throw new CourseCreatorAIError("The AI service is busy right now. Please try again in a moment.");
}

// ---------------------------------------------------------------- outline

export async function generateOutline(
  topic: string,
  difficulty: Difficulty
): Promise<{ outline: OutlineOutput; model: string }> {
  const prompt = buildOutlinePrompt({ topic, difficulty });
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, model } = await completeJson(prompt, 0.5);
    try {
      return { outline: normalizeOutline(data, topic), model };
    } catch (error) {
      lastError = error;
      console.warn("[course-creator] outline validation failed, retrying:", error);
    }
  }
  throw new CourseCreatorAIError("Could not build a course outline for this topic. Try rephrasing it.", {
    cause: lastError,
  });
}

// ---------------------------------------------------------------- content

export async function generateContent(args: {
  topic: string;
  courseTitle: string;
  difficulty: Difficulty;
  toc: OutlineSubtopic[];
  completedSummaries: string[];
  current: OutlineSubtopic;
}): Promise<{ content: ContentOutput; model: string }> {
  // Context strategy: full TOC + one-sentence summaries of finished chapters
  // only (last 6), never earlier chapter bodies. Keeps tokens bounded as a
  // course grows while the model still knows what comes before and after.
  const payload = {
    topic: args.topic,
    course_title: args.courseTitle,
    difficulty: args.difficulty,
    difficulty_guidance: DIFFICULTY_GUIDANCE[args.difficulty],
    course_outline: args.toc.map((t) => ({ id: t.id, title: t.title })),
    previous_chapter_summaries: args.completedSummaries.slice(-6),
    current_chapter: {
      id: args.current.id,
      title: args.current.title,
      description: args.current.description,
      estimated_minutes: args.current.estimatedMinutes,
    },
  };
  const prompt = buildContentPrompt(payload);

  let best: { content: ContentOutput; model: string } | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, model } = await completeJson(prompt, 0.5);

    let parsed: ContentOutput;
    try {
      parsed = parseContent(data, args.current);
    } catch (error) {
      console.warn("[course-creator] content validation failed, retrying:", error);
      continue;
    }

    if (!best || contentWordCount(parsed) > contentWordCount(best.content)) {
      best = { content: parsed, model };
    }
    if (isContentDetailedEnough(parsed)) return { content: parsed, model };
    console.warn(
      `[course-creator] content too shallow (sections=${parsed.sections.length} words=${contentWordCount(parsed)}), retrying`
    );
  }

  // Accept the best shallow attempt rather than fail outright, as long as it is a real chapter.
  if (best && best.content.sections.length >= 3) return best;
  throw new CourseCreatorAIError("The AI could not write this chapter. Please retry.");
}

// ---------------------------------------------------------------- quiz

export async function generateQuiz(args: {
  chapterTitle: string;
  chapterSummary: string;
  content: Pick<ContentOutput, "sections">;
  difficulty: Difficulty;
}): Promise<{ questions: QuizQuestionOutput[]; model: string }> {
  // Quiz agent sees only this chapter's own text, never the rest of the course.
  const prompt = buildQuizPrompt({
    chapter_title: args.chapterTitle,
    chapter_summary: args.chapterSummary,
    difficulty: args.difficulty,
    chapter_content: contentAsText(args.content) || args.chapterSummary,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, model } = await completeJson(prompt, 0.3);
    const questions = normalizeQuiz(data);
    if (questions.length >= 3) return { questions: questions.slice(0, 5), model };
    console.warn(`[course-creator] quiz had only ${questions.length} valid questions, retrying`);
  }
  throw new CourseCreatorAIError("The AI could not build a quiz for this chapter. Please retry.");
}
