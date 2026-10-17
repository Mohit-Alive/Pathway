import type { GenerationEvent } from "@/lib/course-creator/events";
import type { CourseDifficulty } from "@/lib/db/schema";
import type { QuizSubmissionResult } from "@/lib/dal/course-creator";

/** Browser-side helpers for the /api/course-creator endpoints. */

const BASE = "/api/course-creator/courses";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function errorMessage(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : `Request failed (${res.status})`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export function createOutline(topic: string, difficulty: CourseDifficulty) {
  return request<{ courseId: string }>(BASE, json({ topic, difficulty }));
}

export function saveToc(
  courseId: string,
  body: { courseTitle: string; subtopics: { title: string; description: string; estimatedMinutes: number }[] }
) {
  return request<{ success: true }>(`${BASE}/${courseId}/toc`, { method: "PATCH", body: JSON.stringify(body) });
}

export function setCoursePaused(courseId: string, paused: boolean) {
  return request<{ success: true }>(`${BASE}/${courseId}/${paused ? "pause" : "resume"}`, { method: "POST" });
}

export function deleteCourse(courseId: string) {
  return request<{ success: true }>(`${BASE}/${courseId}`, { method: "DELETE" });
}

export function skipChapter(courseId: string, chapterId: string) {
  return request<{ success: true }>(`${BASE}/${courseId}/chapters/${chapterId}/skip`, { method: "POST" });
}

export function submitQuiz(courseId: string, chapterId: string, answers: { questionIndex: number; selected: string }[]) {
  return request<{ result: QuizSubmissionResult }>(
    `${BASE}/${courseId}/chapters/${chapterId}/quiz`,
    json({ answers })
  );
}

export type GenerationTarget =
  | { kind: "next" }
  | { kind: "retry"; chapterId: string }
  | { kind: "regenerate"; chapterId: string };

function generationPath(courseId: string, target: GenerationTarget): string {
  return target.kind === "next"
    ? `${BASE}/${courseId}/generate`
    : `${BASE}/${courseId}/chapters/${target.chapterId}/${target.kind}`;
}

/**
 * Start generating a chapter and report progress events as they arrive.
 * Resolves `{ done: true }` when the course has nothing left to generate,
 * and throws ApiError for HTTP errors or a `generation.error` event.
 */
export async function streamGeneration(
  courseId: string,
  target: GenerationTarget,
  onEvent: (event: GenerationEvent) => void
): Promise<{ done: boolean }> {
  const res = await fetch(generationPath(courseId, target), { method: "POST" });
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);

  // A plain JSON body (rather than a stream) means there was nothing to generate.
  if ((res.headers.get("content-type") ?? "").includes("application/json") || !res.body) {
    return { done: true };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let failure: string | null = null;

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    let event: GenerationEvent | { type: "ping" };
    try {
      event = JSON.parse(line);
    } catch {
      return; // a malformed line must not abort an in-flight generation
    }
    if (event.type === "ping") return;
    if (event.type === "generation.error") failure = event.message;
    onEvent(event);
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  }
  handleLine(buffer);

  if (failure) throw new ApiError(failure, 502);
  return { done: false };
}
