import { skipChapter } from "@/lib/dal/course-creator";
import { errorResponse } from "@/lib/course-creator/http";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ courseId: string; chapterId: string }> }
) {
  try {
    const { courseId, chapterId } = await params;
    await skipChapter(courseId, chapterId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
