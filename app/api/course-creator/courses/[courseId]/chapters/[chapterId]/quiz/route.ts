import { requireUser } from "@/lib/auth";
import { submitQuiz } from "@/lib/dal/course-creator";
import { errorResponse, readJson } from "@/lib/course-creator/http";
import { QuizSubmitInputSchema } from "@/lib/course-creator/schema";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ courseId: string; chapterId: string }> }
) {
  try {
    await requireUser();
    const { courseId, chapterId } = await params;
    const input = QuizSubmitInputSchema.parse(await readJson(req));
    return Response.json({ result: await submitQuiz(courseId, chapterId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}
