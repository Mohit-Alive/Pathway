import {
  ContentOutputSchema,
  MAX_CHAPTERS,
  QuizQuestionSchema,
  type ContentOutput,
  type OutlineOutput,
  type OutlineSubtopic,
  type QuizQuestionOutput,
} from "./schema";

/**
 * Pure helpers that turn whatever JSON an LLM returned into the strict shapes
 * in ./schema. LLMs rename keys, wrap JSON in fences, emit "A)" prefixes and
 * so on; tolerating that here is far cheaper than retrying the model.
 *
 * Nothing in this file touches the network or the database, so it is unit-tested
 * in tests/course-creator/normalize.test.ts.
 */

const THINK_RE = /<think>[\s\S]*?<\/think>/gi;
const JSON_FENCE_RE = /```(?:json)?\s*([\s\S]*?)```/gi;

export function extractJson(text: string): unknown | null {
  if (!text) return null;
  const cleaned = text.replace(THINK_RE, "").trim();

  const candidates: string[] = [cleaned];
  for (const match of cleaned.matchAll(JSON_FENCE_RE)) {
    candidates.push(match[1].trim());
  }
  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
  ] as const) {
    const first = cleaned.indexOf(open);
    const last = cleaned.lastIndexOf(close);
    if (first !== -1 && last > first) candidates.push(cleaned.slice(first, last + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return null;
}

/** Collapse whitespace and cut to `limit` characters on a word boundary. */
export function clip(value: unknown, limit: number): string {
  const text = String(value ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}…`;
}

export function coerceInt(value: unknown, fallback: number): number {
  if (typeof value === "boolean") return fallback;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const match = value.match(/\d+/);
    if (match) return parseInt(match[0], 10);
  }
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(raw: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// ---------------------------------------------------------------- outline

export function normalizeOutline(payload: unknown, topic: string): OutlineOutput {
  if (!isRecord(payload)) throw new Error("outline payload must be an object");

  const rawItems = [payload.subtopics, payload.chapters, payload.modules].find(Array.isArray) as
    | unknown[]
    | undefined;

  const subtopics: OutlineSubtopic[] = [];
  for (const raw of rawItems ?? []) {
    if (!isRecord(raw)) continue;
    const title = clip(raw.title ?? raw.name, 120);
    if (title.length < 3) continue;

    let description = clip(raw.description ?? raw.summary ?? "", 300);
    if (description.length < 5) description = `Learn ${title.toLowerCase()} with practical examples.`;

    const minutes = Math.max(10, Math.min(60, coerceInt(raw.estimated_minutes ?? raw.estimatedMinutes, 25)));

    subtopics.push({
      id: `st_${subtopics.length + 1}`, // server-assigned: unique and sequential
      title,
      description,
      estimatedMinutes: minutes,
    });
    if (subtopics.length === MAX_CHAPTERS) break;
  }

  if (subtopics.length < 3) {
    throw new Error(`outline has only ${subtopics.length} usable chapters`);
  }

  let courseTitle = clip(payload.course_title ?? payload.courseTitle ?? payload.title ?? topic, 150);
  if (courseTitle.length < 3) courseTitle = clip(topic, 150);

  return {
    courseTitle,
    estimatedTotalMinutes: subtopics.reduce((sum, s) => sum + s.estimatedMinutes, 0),
    subtopics,
  };
}

// ---------------------------------------------------------------- content

const MERMAID_STARTS = [
  "flowchart",
  "graph",
  "sequenceDiagram",
  "classDiagram",
  "stateDiagram",
  "erDiagram",
  "gantt",
  "journey",
  "pie",
  "mindmap",
  "timeline",
];

/**
 * Mermaid source is rendered client-side, so only accept recognisable diagram
 * types and reject directives that can run script (click handlers, init blocks,
 * raw HTML). A rejected diagram is dropped from the chapter, not fatal.
 */
export function isSafeMermaid(code: string): boolean {
  const trimmed = code.trim();
  if (trimmed.length < 5 || trimmed.length > 4000) return false;
  if (!MERMAID_STARTS.some((start) => trimmed.startsWith(start))) return false;
  if (/<\s*\/?\s*(script|iframe|img|svg|object|embed|style)/i.test(trimmed)) return false;
  if (/^\s*click\s/im.test(trimmed)) return false;
  if (/%%\{\s*init/i.test(trimmed)) return false;
  if (/javascript:/i.test(trimmed)) return false;
  return true;
}

export function normalizeContentPayload(
  payload: unknown,
  current: Pick<OutlineSubtopic, "id" | "title" | "estimatedMinutes">
): Record<string, unknown> {
  if (!isRecord(payload)) throw new Error("content payload must be an object");

  let sections: unknown = payload.sections;
  if (!Array.isArray(sections)) {
    sections = ["content_sections", "blocks", "items"].map((k) => payload[k]).find(Array.isArray);
  }

  const normalized: Record<string, unknown>[] = [];
  for (const raw of (Array.isArray(sections) ? sections : []) as unknown[]) {
    if (!isRecord(raw)) continue;

    let type = String(raw.type ?? "").trim().toLowerCase();
    if (["diagram", "chart", "flowchart"].includes(type)) type = "mermaid";
    if (!["text", "mermaid", "callout"].includes(type)) {
      if (raw.code || raw.mermaid || raw.diagram) type = "mermaid";
      else if (raw.style) type = "callout";
      else type = "text";
    }

    const section: Record<string, unknown> = { type };

    const title = firstString(raw, ["title", "heading", "name", "label"]);
    if (title) section.title = clip(title, 160);

    if (type === "text" || type === "callout") {
      const markdown = firstString(raw, ["markdown", "content", "text", "body", "value"]);
      if (!markdown) continue;
      section.markdown = markdown.trim();
    }

    if (type === "mermaid") {
      const code = firstString(raw, ["code", "mermaid", "diagram", "graph"]);
      if (!code) continue;
      const fenced = code.trim().match(/^```(?:mermaid)?\s*([\s\S]*?)\s*```$/);
      const clean = (fenced ? fenced[1] : code).trim();
      if (!isSafeMermaid(clean)) continue;
      section.code = clean;
    }

    if (type === "callout") {
      const style = String(raw.style ?? "").trim().toLowerCase();
      section.style = ["insight", "warning", "tip"].includes(style) ? style : "insight";
    }

    normalized.push(section);
  }

  let summary = firstString(payload, ["summary", "key_takeaway", "takeaway", "conclusion"]) ?? "";
  if (summary.trim().length < 10) {
    summary = `${current.title}: key concepts, a worked example and common pitfalls.`;
  }

  const minutes = payload.estimated_read_minutes ?? payload.estimatedReadMinutes ?? payload.estimated_minutes;

  return {
    subtopicId: current.id, // never trust model-supplied ids
    subtopicTitle: current.title,
    estimatedReadMinutes: Math.max(3, Math.min(90, coerceInt(minutes, current.estimatedMinutes))),
    sections: normalized.slice(0, 20),
    summary: clip(summary, 380),
  };
}

export const MIN_CONTENT_SECTIONS = 5;
export const MIN_CONTENT_WORDS = 450;
const MAX_QUIZ_CONTEXT_CHARS = 7000;

export function contentWordCount(content: ContentOutput): number {
  return content.sections.reduce((total, s) => {
    const text = `${"markdown" in s ? s.markdown : ""} ${"code" in s ? s.code : ""}`;
    return total + text.split(/\s+/).filter(Boolean).length;
  }, 0);
}

export function isContentDetailedEnough(content: ContentOutput): boolean {
  return content.sections.length >= MIN_CONTENT_SECTIONS && contentWordCount(content) >= MIN_CONTENT_WORDS;
}

export function parseContent(
  payload: unknown,
  current: Pick<OutlineSubtopic, "id" | "title" | "estimatedMinutes">
): ContentOutput {
  return ContentOutputSchema.parse(normalizeContentPayload(payload, current));
}

/** Plain text of a chapter for the quiz agent (diagrams skipped, size-capped). */
export function contentAsText(content: Pick<ContentOutput, "sections">): string {
  const parts: string[] = [];
  for (const section of content.sections) {
    if (section.type === "mermaid") continue;
    if (section.title) parts.push(section.title);
    parts.push(section.markdown);
  }
  return parts.join("\n\n").slice(0, MAX_QUIZ_CONTEXT_CHARS);
}

// ---------------------------------------------------------------- quiz

const ORDINALS: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3, last: 3 };
const ORDINAL_REF_RE = /\b(?:the\s+)?(first|second|third|fourth|last)\s+(?:option|choice|answer)\b/gi;
// Capital letters only: "answer a question" is prose, "Option B" is a reference.
const LETTER_REF_RE = /\b(?:[Oo]ption|[Cc]hoice|[Aa]nswer)\s+\(?([A-D1-4])\)?(?![\w'])/g;

function quoteOption(options: string[], index: number, original: string): string {
  if (index < 0 || index >= options.length) return original;
  const text = options[index];
  return `“${text.length <= 60 ? text : `${text.slice(0, 57)}…`}”`;
}

/**
 * Options are shuffled before display, so "the first option" / "option B" in an
 * explanation would point at the wrong thing. Replace them with the option text.
 */
export function resolveOptionReferences(explanation: string, options: string[]): string {
  return explanation
    .replace(ORDINAL_REF_RE, (match, word: string) => quoteOption(options, ORDINALS[word.toLowerCase()], match))
    .replace(LETTER_REF_RE, (match, label: string) => {
      const index = /\d/.test(label) ? parseInt(label, 10) - 1 : "ABCD".indexOf(label);
      return quoteOption(options, index, match);
    });
}

export function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function normalizeQuiz(payload: unknown, rng: () => number = Math.random): QuizQuestionOutput[] {
  const items = isRecord(payload) ? payload.questions : payload;
  if (!Array.isArray(items)) return [];

  const questions: QuizQuestionOutput[] = [];
  const seen = new Set<string>();

  for (const raw of items) {
    if (!isRecord(raw)) continue;

    const rawOptions = Array.isArray(raw.options) ? raw.options : Array.isArray(raw.choices) ? raw.choices : [];
    const options = rawOptions
      .filter((o) => String(o ?? "").trim())
      .map((o) => clip(o, 200).replace(/^\s*(?:[A-Da-d][).:]|\d[).:])\s+/, ""));
    if (options.length !== 4) continue;

    const answer = raw.correct_answer ?? raw.correctAnswer ?? raw.answer;
    let resolved: string | undefined;
    if (typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < 4) {
      resolved = options[answer];
    } else if (typeof answer === "string") {
      const trimmed = answer.trim();
      const letter = trimmed.match(/^([A-Da-d])[).:]?$/);
      if (letter) {
        resolved = options["abcd".indexOf(letter[1].toLowerCase())];
      } else {
        const stripped = trimmed.replace(/^\s*[A-Da-d][).:]\s+/, "").toLowerCase();
        resolved = options.find((o) => o.toLowerCase() === stripped);
      }
    }
    if (!resolved) continue;

    const questionText = clip(raw.question, 480);
    if (!questionText || seen.has(questionText.toLowerCase())) continue;

    const explanation = resolveOptionReferences(
      String(raw.explanation || `The correct answer is: ${resolved}.`),
      options
    );

    // LLMs favour option A; shuffle so the answer is not always in the same slot.
    const parsed = QuizQuestionSchema.safeParse({
      question: questionText,
      options: shuffle(options, rng),
      correctAnswer: resolved,
      explanation: clip(explanation, 480),
    });
    if (!parsed.success) continue;

    questions.push(parsed.data);
    seen.add(questionText.toLowerCase());
  }
  return questions;
}
