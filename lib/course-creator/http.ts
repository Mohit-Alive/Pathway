import "server-only";
import { ZodError } from "zod";
import { UnauthorizedError } from "@/lib/auth";
import { claimGeneration } from "@/lib/dal/course-creator";
import { CourseCreatorAIError } from "./ai";
import {
  CourseCreatorConflictError,
  CourseCreatorNotFoundError,
  CourseCreatorRateLimitError,
  CourseCreatorValidationError,
} from "./errors";
import { runClaimedGeneration, type GenerationEvent } from "./orchestrator";
import type { GenerationMode } from "./state";

/** Map any error thrown by the Course Creator to a JSON error response. */
export function errorResponse(error: unknown): Response {
  if (error instanceof UnauthorizedError || (error as Error)?.name === "UnauthorizedError") {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (error instanceof CourseCreatorNotFoundError) {
    return Response.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof CourseCreatorConflictError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof CourseCreatorValidationError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof CourseCreatorRateLimitError) {
    return Response.json({ error: error.message }, { status: 429 });
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return Response.json({ error: `${where}${issue?.message ?? "Invalid request"}` }, { status: 400 });
  }
  if (error instanceof CourseCreatorAIError) {
    return Response.json({ error: error.message }, { status: 502 });
  }

  console.error("[course-creator] unhandled API error:", error);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

/** Parse a JSON body; a missing or malformed body becomes `{}` so zod reports the real problem. */
export async function readJson(req: Request): Promise<unknown> {
  return req.json().catch(() => ({}));
}

const HEARTBEAT_MS = 10_000;

/**
 * Claim a chapter, then stream its generation as newline-delimited JSON events
 * (see GenerationEvent). Claim errors (409 etc.) are thrown before any bytes
 * are sent so the client gets a normal HTTP error.
 *
 * Generation keeps running and persists its checkpoint even if the browser
 * disconnects mid-stream; enqueue failures are swallowed on purpose.
 */
export async function streamGeneration(
  courseId: string,
  mode: GenerationMode,
  targetOutlineId?: string
): Promise<Response> {
  const result = await claimGeneration(courseId, mode, targetOutlineId);
  if (result.kind === "done") {
    return Response.json({ done: true });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: GenerationEvent | { type: "ping" }) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          /* client went away; generation still completes and persists */
        }
      };

      // LLM calls can be silent for 30s+; heartbeats stop idle proxies closing the connection.
      const heartbeat = setInterval(() => send({ type: "ping" }), HEARTBEAT_MS);

      void runClaimedGeneration(result.claim, send).finally(() => {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
