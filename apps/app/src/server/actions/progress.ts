"use server";

import { Query } from "node-appwrite";
import { revalidatePath } from "next/cache";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { resolveEntitlement } from "@amarbhaiya/server/appwrite/access";
import {
  findLessonProgressRow,
  recomputeEnrollmentProgress,
  upsertLessonProgressRow,
} from "@amarbhaiya/server/appwrite/progress";
import { isActiveEnrollmentRow } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { revalidateEach } from "@/lib/utils/revalidate";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

function isCompletedProgressRow(row: Record<string, unknown>): boolean {
  return typeof row.completedAt === "string" && row.completedAt.trim().length > 0;
}

/**
 * How completion was triggered (LMS-02):
 * - "manual": explicit "Mark as complete" button — allowed regardless
 *   of watched percent.
 * - "auto": video-ended auto-complete — requires >=95% watched.
 * - "api": programmatic API completion — requires >=95% watched.
 */
export type LessonCompletionSource = "manual" | "auto" | "api";

const MIN_WATCHED_PERCENT_FOR_AUTO_COMPLETE = 95;

export async function completeLessonForUser({
  courseId,
  lessonId,
  userId,
  source = "api",
}: {
  courseId: string;
  lessonId: string;
  userId: string;
  source?: LessonCompletionSource;
}): Promise<ActionResult> {
  if (!courseId || !lessonId || !userId) {
    return actionError("Missing course or lesson ID");
  }

  const caller = await requireAuth();
  if (caller.$id !== userId && !caller.labels?.includes("admin")) {
    return actionError("Forbidden");
  }

  try {
    const { tablesDB } = await createAdminClient();
    const [courseRow, lessonRow] = await Promise.all([
      tablesDB.getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.courses,
        rowId: courseId,
      }).catch(() => null),
      tablesDB.getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.lessons,
        rowId: lessonId,
      }).catch(() => null),
    ]);

    if (!courseRow || !lessonRow) {
      return actionError("Course or lesson not found");
    }

    const lesson = lessonRow as AnyRow;
    if (String(lesson.courseId ?? "") !== courseId) {
      return actionError("Lesson does not belong to this course");
    }

    const course = courseRow as AnyRow;
    if (course.isPublished === false) {
      return actionError("Course is not available");
    }

    const completionTimestamp = new Date().toISOString();

    // LMS-01: entitlement (free course, qualifying enrollment, or — for
    // subscription courses — active subscription / legacy paid enrollment).
    // Preview-only access can watch but cannot complete.
    const entitlement = await resolveEntitlement({ courseId, userId, lessonId });
    if (!entitlement.canComplete) {
      return actionError("Enrollment required");
    }

    // LMS-02: auto/api completion requires the lesson to have actually
    // been watched (>=95% saved progress). The manual button is an
    // explicit user action and may complete at any percent. Already
    // completed lessons stay idempotent regardless of source.
    const existingProgress = await findLessonProgressRow(tablesDB, {
      userId,
      lessonId,
      courseId,
    });
    const existingPercent = Number(existingProgress?.percentComplete ?? 0);
    const alreadyCompletedBefore =
      typeof existingProgress?.completedAt === "string" &&
      existingProgress.completedAt.trim().length > 0;
    if (
      source !== "manual" &&
      !alreadyCompletedBefore &&
      !(Number.isFinite(existingPercent) && existingPercent >= MIN_WATCHED_PERCENT_FOR_AUTO_COMPLETE)
    ) {
      return actionError(
        `Lesson must be at least ${MIN_WATCHED_PERCENT_FOR_AUTO_COMPLETE}% watched before it can be marked complete`
      );
    }

    const enrollments = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.enrollments,
      queries: [
        Query.equal("courseId", [courseId]),
        Query.equal("userId", [userId]),
        Query.limit(10),
      ],
    });

    const enrollmentRow = enrollments.rows.find((row) =>
      isActiveEnrollmentRow(row as AnyRow)
    ) as AnyRow | undefined;

    const progressWrite = await upsertLessonProgressRow(tablesDB, {
      userId,
      courseId,
      lessonId,
      percentComplete: 100,
      completedAt: completionTimestamp,
    });

    if (progressWrite.alreadyCompleted) {
      return actionSuccess();
    }

    // LMS-02: log every new completion for audit / support tracing.
    console.info(
      JSON.stringify({
        event: "lesson_completed",
        userId,
        courseId,
        lessonId,
        source,
        completedAt: completionTimestamp,
      })
    );

    if (!enrollmentRow) {
      revalidatePath(`/app/learn/${courseId}/${lessonId}`);
      return actionSuccess();
    }

    // LMS-03: recompute denormalized enrollment progress from live
    // lessons (single shared definition).
    const recomputed = await recomputeEnrollmentProgress(tablesDB, enrollmentRow);

    if (
      recomputed.progress >= 100 &&
      recomputed.totalLessons > 0 &&
      String(enrollmentRow.status ?? "active") !== "completed"
    ) {
      try {
        const { _issueCertificate } = await import("./certificate");
        const certificateFormData = new FormData();
        certificateFormData.set("courseId", courseId);
        const certificateResult = await _issueCertificate(certificateFormData);
        if (!certificateResult.ok) {
          console.error(
            "[CompleteLesson] certificate auto-issue failed (non-blocking)",
            { courseId, userId, error: certificateResult.error }
          );
        }
      } catch (certError) {
        console.error("Failed to auto-generate certificate:", certError);
      }
    }

    revalidatePath(`/app/learn/${courseId}/${lessonId}`);
    revalidatePath("/app/courses");
    revalidatePath("/app/dashboard");
    revalidateEach(
      getCourseDetailPaths(courseId, typeof course.slug === "string" ? course.slug : "")
    );
    return actionSuccess();
  } catch (error) {
    console.error("[CompleteLesson] failed", error);
    const raw = error instanceof Error ? error.message : "Failed to mark complete";
    const safe = raw.toLowerCase().includes("appwrite") || raw.toLowerCase().includes("document")
      ? "Failed to mark complete"
      : raw;
    return actionError(safe);
  }
}

// ── Mark Lesson Complete ────────────────────────────────────────────────────
// OPTIMIZATION: Instead of recalculating progress from scratch every time,
// we cache progress in the enrollment row. This prevents N+1 queries.

export async function markLessonCompleteAction(
  formData: FormData
): Promise<ActionResult> {
  try {
    const user = await requireAuth();
    const courseId = String(formData.get("courseId") ?? "");
    const lessonId = String(formData.get("lessonId") ?? "");
    // This form action backs the explicit "Mark as complete" button
    // (hidden source=manual field in the learn page). Anything else is
    // treated as a strict api completion.
    const source: LessonCompletionSource =
      String(formData.get("source") ?? "manual") === "manual" ? "manual" : "api";
    return await completeLessonForUser({ courseId, lessonId, userId: user.$id, source });
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Unexpected error");
  }
}

// ── Get Course Progress ─────────────────────────────────────────────────────

export async function getCourseProgress(
  courseId: string,
  userId: string
): Promise<{ completedLessonIds: string[]; percent: number }> {
  // SECURITY: Verify caller owns this data or is admin
  const caller = await requireAuth();
  if (caller.$id !== userId && !caller.labels?.includes("admin")) {
    return { completedLessonIds: [], percent: 0 };
  }

  const { tablesDB } = await createAdminClient();

  try {
    const [progressRows, lessonRows] = await Promise.all([
      listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.progress, [
        Query.equal("courseId", [courseId]),
        Query.equal("userId", [userId]),
      ]),
      listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.lessons, [
        Query.equal("courseId", [courseId]),
      ]),
    ]);

    // LMS-03: intersect with live lessons so deleted lessons cannot
    // inflate this user's completion (matches recomputeEnrollmentProgress).
    const liveLessonIds = new Set(lessonRows.map((row) => row.$id));
    const completedLessonIds = Array.from(
      new Set(
        progressRows
          .filter((row) => isCompletedProgressRow(row))
          .map((row) => String(row.lessonId ?? ""))
          .filter((lessonId) => lessonId.length > 0 && liveLessonIds.has(lessonId))
      )
    );

    const percent =
      lessonRows.length > 0
        ? Math.round((completedLessonIds.length / lessonRows.length) * 100)
        : 0;

    return { completedLessonIds, percent };
  } catch {
    return { completedLessonIds: [], percent: 0 };
  }
}
