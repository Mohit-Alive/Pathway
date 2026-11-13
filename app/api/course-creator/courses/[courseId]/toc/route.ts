import { requireUser } from "@/lib/auth";
import { updateToc } from "@/lib/dal/course-creator";
import { errorResponse, readJson } from "@/lib/course-creator/http";
import { TocInputSchema } from "@/lib/course-creator/schema";

/** Replace the draft outline with the learner's edited chapter list (only while in TOC review). */
export async function PATCH(req: Request, { params }: { params: Promise<{ courseId: string }> }) {
  try {
    await requireUser();
    const { courseId } = await params;
    await updateToc(courseId, TocInputSchema.parse(await readJson(req)));
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
