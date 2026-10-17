import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shell/PageHeader";
import { CourseWorkspace } from "@/components/course-creator/CourseWorkspace";
import { CourseCreatorNotFoundError } from "@/lib/course-creator/errors";
import { getAiCourse } from "@/lib/dal/course-creator";

export default async function CourseCreatorCoursePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  let course;
  try {
    course = await getAiCourse(courseId);
  } catch (error) {
    if (error instanceof CourseCreatorNotFoundError) notFound();
    throw error;
  }

  return (
    <>
      <PageHeader
        title={course.title}
        leading={
          <Link
            href="/course-creator"
            aria-label="Back to Course Creator"
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-50"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
        }
      />
      <div className="flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
        <CourseWorkspace course={course} />
      </div>
    </>
  );
}
