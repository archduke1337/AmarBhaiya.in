import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpenCheck, CheckCircle2, Download, Lock, MessageSquareMore } from "lucide-react";

import { postCourseCommentFormAction } from "@/server/actions/form-wrappers";
import { getCourseComments } from "@/server/actions/comments";
import { enrollInCourseFormAction } from "@/server/actions/enrollment-form-wrapper";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { userHasCourseAccess } from "@amarbhaiya/server/appwrite/access";
import { getPublicCourseBySlug } from "@amarbhaiya/server/appwrite/dashboard-data";
import { formatRelativeTime } from "@/lib/utils/format";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ payment?: string; paymentId?: string }>;
};

export default async function CoursePlayerPage({ params, searchParams }: PageProps) {
  const user = await requireAuth();
  const { id } = await params;
  const query = await searchParams;
  const paymentSuccess = query?.payment === "success";
  const paymentId =
    typeof query?.paymentId === "string" && query.paymentId.length > 0
      ? query.paymentId
      : "";

  const course = await getPublicCourseBySlug(id);
  if (!course) {
    notFound();
  }

  const hasFullAccess = await userHasCourseAccess({
    courseId: course.id,
    userId: user.$id,
  });
  const courseComments = hasFullAccess ? await getCourseComments(course.id) : [];

  const modules = course.modules.map((module) => ({
    id: module.id,
    title: module.title,
    lessons: module.lessons.map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      durationMinutes: Math.max(0, Math.round(lesson.duration / 60)),
      isFree: lesson.isFree,
      isFreePreview: lesson.isFreePreview,
    })),
  }));

  const previewModules = modules
    .map((module) => ({
      ...module,
      lessons: module.lessons.filter((lesson) => lesson.isFree || lesson.isFreePreview),
    }))
    .filter((module) => module.lessons.length > 0);

  const visibleModules = hasFullAccess ? modules : previewModules;
  const firstVisibleLessonId =
    visibleModules.flatMap((module) => module.lessons)[0]?.id ?? "";
  const courseHref = `/courses/${course.slug || course.id}`;
  const isPaidCourse = course.accessModel !== "free";
  const courseSignals = [
    {
      icon: BookOpenCheck,
      title: "Learn in order",
      body: "Modules and lessons are arranged to keep the next step obvious, even on a phone.",
    },
    {
      icon: Download,
      title: "Find notes inside lessons",
      body: "Lesson notes and files stay with the lesson resources instead of being hidden somewhere else.",
    },
    {
      icon: MessageSquareMore,
      title: "Ask at the right level",
      body: "Course discussion stays here. Lesson-specific doubts stay inside each lesson page.",
    },
  ];

  return (
    <div className="space-y-6 pb-6">
      {paymentSuccess && (
        <div className="rounded-2xl border-2 border-emerald-500/40 bg-emerald-500/[0.06] p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-500" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-heading text-lg font-normal tracking-[-0.02em]">
                  Payment successful — you&apos;re enrolled in {course.title}
                </p>
                <p className="text-sm font-medium text-muted-foreground">
                  Your receipt reference is{" "}
                  <span className="font-bold text-foreground">{paymentId || "available in billing"}</span>
                  . Keep it handy for support queries — a copy is also saved in your billing history.
                </p>
              </div>
            </div>
            {firstVisibleLessonId ? (
              <Button asChild size="lg" className="shrink-0">
                <Link href={`/app/learn/${course.id}/${firstVisibleLessonId}`}>Start learning</Link>
              </Button>
            ) : null}
          </div>
        </div>
      )}

      <div className="space-y-5 rounded-2xl border border-border/40 bg-surface p-6">
        <div className="flex flex-wrap gap-2">
          <Badge variant="ghost">{course.accessModel}</Badge>
          <Badge variant="secondary">{course.totalLessons} lessons</Badge>
        </div>

        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-3">
            <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Course overview
            </p>
            <h1 className="font-heading text-3xl font-normal tracking-[-0.02em] md:text-5xl">
              {course.title}
            </h1>
            <p className="max-w-3xl text-sm font-medium leading-7 text-muted-foreground">
              Pehle structure samjho, phir lesson open karo. Lesson-specific
              notes aur doubts lesson page ke andar rahenge. Course planning,
              pacing, aur general questions yahin discuss kar sakte ho.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {firstVisibleLessonId ? (
              <Button asChild size="lg">
                <Link href={`/app/learn/${course.id}/${firstVisibleLessonId}`}>
                  {hasFullAccess ? "Start course" : "Start preview"}
                </Link>
              </Button>
            ) : null}

            {course.price === 0 && (
              <form action={enrollInCourseFormAction}>
                <input type="hidden" name="courseId" value={course.id} />
                <Button type="submit" variant="secondary" size="lg">
                  Ensure free enrollment
                </Button>
              </form>
            )}

            {!hasFullAccess && isPaidCourse ? (
              <Button asChild variant="outline" size="lg">
                <Link href={courseHref}>View enrollment options</Link>
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <section className="grid gap-4 lg:grid-cols-3">
        {courseSignals.map((item) => (
          <div
            key={item.title}
            className="space-y-3 rounded-2xl border border-border/40 bg-surface p-5"
          >
            <item.icon className="size-4" />
            <h2 className="font-heading text-xl font-normal tracking-[-0.02em]">
              {item.title}
            </h2>
            <p className="text-sm font-medium leading-7 text-foreground/80">{item.body}</p>
          </div>
        ))}
      </section>

      {!hasFullAccess && isPaidCourse ? (
        <div className="rounded-2xl border border-border/40 bg-surface p-5 text-sm text-muted-foreground">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 size-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium text-foreground">
                Full course access enrollment ke baad unlock hota hai.
              </p>
              <p>
                Free preview lessons agar available hain toh neeche open kar sakte ho.
                Baaki videos, resources, aur discussion course access ke saath unlock honge.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {visibleModules.length === 0 ? (
        <div className="rounded-2xl border border-border/40 bg-surface p-5 text-sm text-muted-foreground">
          {hasFullAccess
            ? "Is course mein abhi lessons add nahi hue hain."
            : "Is course ka free preview abhi available nahi hai."}
        </div>
      ) : (
        <section className="space-y-4">
          {visibleModules.map((module, moduleIndex) => (
            <div key={module.id} className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
              <div className="border-b-2 border-border px-5 py-4">
                <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
                  Module {moduleIndex + 1}
                </p>
                <h2 className="mt-1 font-heading text-2xl font-normal tracking-[-0.02em]">
                  {module.title}
                </h2>
              </div>

              <ul className="divide-y-2 divide-border">
                {module.lessons.map((lesson, lessonIndex) => (
                  <li key={lesson.id}>
                    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold leading-6">
                          Lesson {lessonIndex + 1}: {lesson.title}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {lesson.durationMinutes > 0
                            ? `${lesson.durationMinutes} min`
                            : "Duration not set"}
                          {!hasFullAccess && (lesson.isFree || lesson.isFreePreview)
                            ? " · Preview available"
                            : ""}
                        </p>
                      </div>

                      {hasFullAccess || lesson.isFree || lesson.isFreePreview ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/app/learn/${course.id}/${lesson.id}`}>Open lesson</Link>
                        </Button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Lock className="size-3" />
                          Locked
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      <div className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
        <div className="border-b-2 border-border px-5 py-3">
          <h2 className="font-heading text-lg font-normal tracking-[-0.02em]">
            Course Discussion ({courseComments.length})
          </h2>
          <p className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Pacing, planning, aur course-level questions ke liye
          </p>
        </div>

        {hasFullAccess ? (
          <>
            <form
              action={postCourseCommentFormAction}
              className="border-b-2 border-border p-5 space-y-3"
            >
              <input type="hidden" name="courseId" value={course.id} />
              <Textarea
                name="text"
                required
                minLength={2}
                placeholder="Course plan, pacing, ya general doubt pooch sakte ho..."
              />
              <div className="flex justify-end">
                <Button type="submit" size="sm">
                  Post to course discussion
                </Button>
              </div>
            </form>

            <div className="divide-y-2 divide-border">
              {courseComments.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">
                  Abhi course-wide comments nahi hain. Agar planning ya pacing ka doubt hai, yahin start karo.
                </p>
              ) : null}
              {courseComments.map((comment) => (
                <div key={comment.id} className="px-5 py-3">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-xs font-medium">{comment.userName}</span>
                    {comment.userRole !== "student" ? (
                      <span className="border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                        {comment.userRole}
                      </span>
                    ) : null}
                    <span className="text-[10px] text-muted-foreground">
                      {comment.createdAt ? formatRelativeTime(comment.createdAt) : ""}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                    {comment.text}
                  </p>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="px-5 py-4 text-sm text-muted-foreground">
            Course discussion join karne ke liye enroll karna hoga.
          </div>
        )}
      </div>
    </div>
  );
}
