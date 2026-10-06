import { errorResponse, streamGeneration } from "@/lib/course-creator/http";

// One chapter = content agent + quiz agent, each with its own timeout and retries.
export const maxDuration = 300;

/**
 * Generate the next chapter. Responds with an NDJSON event stream, or
 * `{ done: true }` when there is nothing left to generate.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await params;
    return await streamGeneration(courseId, "next");
  } catch (error) {
    return errorResponse(error);
  }
}
