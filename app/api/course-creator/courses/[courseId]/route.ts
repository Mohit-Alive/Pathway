import { deleteAiCourse, getAiCourse } from "@/lib/dal/course-creator";
import { errorResponse } from "@/lib/course-creator/http";

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { courseId } = await params;
    return Response.json({ course: await getAiCourse(courseId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { courseId } = await params;
    await deleteAiCourse(courseId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
