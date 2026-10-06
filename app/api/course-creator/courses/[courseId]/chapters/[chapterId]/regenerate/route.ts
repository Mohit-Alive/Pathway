import { errorResponse, streamGeneration } from "@/lib/course-creator/http";

export const maxDuration = 300;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ courseId: string; chapterId: string }> }
) {
  try {
    const { courseId, chapterId } = await params;
    return await streamGeneration(courseId, "regenerate", chapterId);
  } catch (error) {
    return errorResponse(error);
  }
}
