import { pauseCourse } from "@/lib/dal/course-creator";
import { errorResponse } from "@/lib/course-creator/http";

export async function POST(_req: Request, { params }: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await params;
    await pauseCourse(courseId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
