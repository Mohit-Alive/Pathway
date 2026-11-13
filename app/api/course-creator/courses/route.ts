import { requireUser } from "@/lib/auth";
import { listAiCourses } from "@/lib/dal/course-creator";
import { createCourseOutline } from "@/lib/course-creator/orchestrator";
import { errorResponse, readJson } from "@/lib/course-creator/http";
import { CreateOutlineInputSchema } from "@/lib/course-creator/schema";

// The outline agent is one LLM call (with a model fallback), well under a minute.
export const maxDuration = 60;

export async function GET() {
  try {
    return Response.json({ courses: await listAiCourses() });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Stage 1: generate an outline and save the course as a draft awaiting TOC review. */
export async function POST(req: Request) {
  try {
    await requireUser(); // authenticate before validating, so signed-out callers learn nothing
    const { topic, difficulty } = CreateOutlineInputSchema.parse(await readJson(req));
    const courseId = await createCourseOutline(topic, difficulty);
    return Response.json({ courseId }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
