import Link from "next/link";
import { ChevronRight, WandSparkles } from "lucide-react";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/ui/empty-state";
import { CreateCourseForm } from "@/components/course-creator/CreateCourseForm";
import { CourseStatusBadge, DIFFICULTY_LABEL } from "@/components/course-creator/status";
import { listAiCourses } from "@/lib/dal/course-creator";

export default async function CourseCreatorPage() {
  const courses = await listAiCourses();

  return (
    <>
      <PageHeader
        title="Course Creator"
        badge={
          <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
            AI
          </span>
        }
      />

      <div className="flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-5xl space-y-10">
          <div className="mx-auto max-w-2xl">
            <CreateCourseForm />
          </div>

          <section>
            <h2 className="mb-4 text-xs font-extrabold uppercase tracking-wider text-slate-500">Your courses</h2>
            {courses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white">
                <EmptyState
                  icon={<WandSparkles className="h-5 w-5" />}
                  title="No generated courses yet"
                  description="Describe a topic above and Pathway will design a course just for you."
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {courses.map((course) => (
                  <Link
                    key={course.id}
                    href={`/course-creator/${course.id}`}
                    className="group flex min-h-[190px] flex-col rounded-2xl border border-slate-100 bg-white p-5 shadow-sm transition-all hover:border-blue-500 hover:shadow-md"
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <CourseStatusBadge status={course.status} />
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        {DIFFICULTY_LABEL[course.difficulty]}
                      </span>
                    </div>
                    <h3 className="mb-1 text-base font-bold text-slate-900 transition-colors group-hover:text-blue-600">
                      {course.title}
                    </h3>
                    <p className="mb-4 line-clamp-2 flex-1 text-sm font-medium text-slate-500">{course.topic}</p>

                    <div
                      role="progressbar"
                      aria-valuenow={course.progress.percentage}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Course progress"
                      className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                    >
                      <div className="h-full rounded-full bg-blue-600" style={{ width: `${course.progress.percentage}%` }} />
                    </div>
                    <div className="mt-3 flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                      <span>
                        {course.progress.completed + course.progress.skipped}/{course.progress.total} chapters
                      </span>
                      <span className="flex items-center gap-1 text-blue-600 transition-transform group-hover:translate-x-1">
                        Open <ChevronRight className="h-3 w-3" />
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
