import { ID, Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";
import type { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

type TablesDbClient = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];

export type ProgressRow = Record<string, unknown> & {
  $id: string;
  courseId?: unknown;
  lessonId?: unknown;
  percentComplete?: unknown;
  completedAt?: unknown;
};

function normalizePercentComplete(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(100, Math.max(0, Math.round(value)));
}

function getCompletedAtValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getPercentCompleteValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function findLessonProgressRow(
  tablesDB: TablesDbClient,
  {
    userId,
    lessonId,
    courseId,
  }: {
    userId: string;
    lessonId: string;
    courseId?: string;
  }
): Promise<ProgressRow | null> {
  const result = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.progress,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("lessonId", [lessonId]),
      Query.limit(1),
    ],
  });

  const row = (result.rows[0] as ProgressRow | undefined) ?? null;
  if (!row) {
    return null;
  }

  if (courseId && String(row.courseId ?? "") !== courseId) {
    return null;
  }

  return row;
}

export async function upsertLessonProgressRow(
  tablesDB: TablesDbClient,
  {
    userId,
    courseId,
    lessonId,
    percentComplete,
    completedAt,
  }: {
    userId: string;
    courseId: string;
    lessonId: string;
    percentComplete: number;
    completedAt?: string;
  }
): Promise<{
  rowId: string;
  percentComplete: number;
  completedAt: string;
  alreadyCompleted: boolean;
}> {
  const desiredPercent = normalizePercentComplete(percentComplete);
  const desiredCompletedAt = getCompletedAtValue(completedAt);

  const applyToExistingRow = async (row: ProgressRow) => {
    const existingCompletedAt = getCompletedAtValue(row.completedAt);
    if (existingCompletedAt) {
      return {
        rowId: row.$id,
        percentComplete: getPercentCompleteValue(row.percentComplete),
        completedAt: existingCompletedAt,
        alreadyCompleted: true,
      };
    }

    const existingPercent = getPercentCompleteValue(row.percentComplete);
    const nextPercent = Math.max(existingPercent, desiredPercent);
    const updateData: Record<string, unknown> = {};

    if (nextPercent > existingPercent) {
      updateData.percentComplete = nextPercent;
    }

    if (desiredCompletedAt) {
      updateData.completedAt = desiredCompletedAt;
    }

    if (Object.keys(updateData).length > 0) {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.progress,
        rowId: row.$id,
        data: updateData,
      });
    }

    return {
      rowId: row.$id,
      percentComplete: nextPercent,
      completedAt: desiredCompletedAt,
      alreadyCompleted: false,
    };
  };

  const existingRow = await findLessonProgressRow(tablesDB, {
    userId,
    lessonId,
    courseId,
  });

  if (existingRow) {
    return applyToExistingRow(existingRow);
  }

  try {
    const rowId = ID.unique();
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.progress,
      rowId,
      data: {
        userId,
        courseId,
        lessonId,
        completedAt: desiredCompletedAt,
        percentComplete: desiredPercent,
      },
    });

    return {
      rowId,
      percentComplete: desiredPercent,
      completedAt: desiredCompletedAt,
      alreadyCompleted: false,
    };
  } catch (error) {
    const appwriteError = error as { code?: number };
    if (appwriteError.code !== 409) {
      throw error;
    }

    const conflictedRow = await findLessonProgressRow(tablesDB, {
      userId,
      lessonId,
      courseId,
    });

    if (!conflictedRow) {
      throw error;
    }

    return applyToExistingRow(conflictedRow);
  }
}

// ── Enrollment progress recomputation (LMS-03) ──────────────────────────────
// Single definition used by lesson completion, curriculum edits, lesson /
// module deletion, and certificate eligibility. Three historical
// definitions (raw progress-row count, cached enrollment.progress, and
// dashboard reads) converge here: live lessons for the course are the
// denominator, and only progress rows for still-existing lessons count.

export type EnrollmentProgressSummary = {
  totalLessons: number;
  completedLessons: number;
  progress: number;
  status: string;
};

type EnrollmentProgressRow = Record<string, unknown> & { $id: string };

function isCompletedLessonProgressRow(row: Record<string, unknown>): boolean {
  if (typeof row.completedAt === "string" && row.completedAt.trim().length > 0) {
    return true;
  }
  const percent = Number(row.percentComplete ?? 0);
  return Number.isFinite(percent) && percent >= 100;
}

/**
 * Recompute one enrollment's denormalized completedLessons / progress /
 * status from live lesson + progress rows and persist the result.
 *
 * - completedAt is set (preserving the existing value when already set)
 *   only while progress is still 100%; otherwise it is cleared.
 * - status becomes "completed" at 100%, "active" otherwise, except a
 *   cancelled enrollment stays cancelled.
 */
export async function recomputeEnrollmentProgress(
  tablesDB: TablesDbClient,
  enrollmentRow: EnrollmentProgressRow
): Promise<EnrollmentProgressSummary> {
  const courseId = String(enrollmentRow.courseId ?? "");
  const userId = String(enrollmentRow.userId ?? "");

  const [lessonRows, progressRows] = await Promise.all([
    listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.lessons, [
      Query.equal("courseId", [courseId]),
    ]),
    listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.progress, [
      Query.equal("courseId", [courseId]),
      Query.equal("userId", [userId]),
    ]),
  ]);

  const liveLessonIds = new Set(lessonRows.map((row) => row.$id));
  const completedLessonIds = new Set<string>();
  for (const row of progressRows) {
    const lessonId = String(row.lessonId ?? "");
    if (lessonId && liveLessonIds.has(lessonId) && isCompletedLessonProgressRow(row)) {
      completedLessonIds.add(lessonId);
    }
  }

  const totalLessons = lessonRows.length;
  const completedLessons = completedLessonIds.size;
  const progress =
    totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;
  const isComplete = totalLessons > 0 && progress >= 100;

  const existingStatus = String(enrollmentRow.status ?? "active");
  const status =
    existingStatus === "cancelled"
      ? "cancelled"
      : isComplete
        ? "completed"
        : "active";

  const existingCompletedAt = getCompletedAtValue(enrollmentRow.completedAt);
  const data: Record<string, unknown> = {
    completedLessons,
    progress,
    status,
    completedAt: isComplete
      ? existingCompletedAt || new Date().toISOString()
      : null,
  };

  try {
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.enrollments,
      rowId: enrollmentRow.$id,
      data,
    });
  } catch (error) {
    // Clearing a datetime column with null is rejected on some Appwrite
    // setups; retry without the completedAt field rather than failing
    // the whole recomputation (counts/status are the critical fields).
    if (data.completedAt !== null) {
      throw error;
    }
    console.error(
      "[RecomputeEnrollmentProgress] completedAt clear rejected, retrying without it",
      error instanceof Error ? error.message : error
    );
    const withoutCompletedAt = { ...data };
    delete withoutCompletedAt.completedAt;
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.enrollments,
      rowId: enrollmentRow.$id,
      data: withoutCompletedAt,
    });
  }

  return { totalLessons, completedLessons, progress, status };
}

/**
 * Upper bound for the bulk recompute used by curriculum / delete hooks.
 * Courses with more enrollments than this still get their lesson stats
 * synced; remaining enrollments converge on next lesson completion.
 */
export const MAX_COURSE_ENROLLMENT_RECOMPUTES = 500;

/**
 * Recompute progress for every enrollment of a course (bounded).
 * Used after lesson create/update/delete so removing or adding a
 * lesson cannot leave stale 100% / completed enrollments behind.
 * Failures are logged per-row and do not abort the caller's action.
 */
export async function recomputeProgressForCourseEnrollments(
  tablesDB: TablesDbClient,
  courseId: string
): Promise<EnrollmentProgressSummary[]> {
  const enrollmentRows = await listAllRows<AnyRow>(
    tablesDB,
    APPWRITE_CONFIG.tables.enrollments,
    [Query.equal("courseId", [courseId])]
  );

  const boundedRows = enrollmentRows.slice(0, MAX_COURSE_ENROLLMENT_RECOMPUTES);
  if (enrollmentRows.length > boundedRows.length) {
    console.warn(
      `[RecomputeEnrollmentProgress] course ${courseId} has ${enrollmentRows.length} enrollments; recomputing first ${boundedRows.length}`
    );
  }

  const summaries: EnrollmentProgressSummary[] = [];
  for (const enrollmentRow of boundedRows) {
    try {
      summaries.push(await recomputeEnrollmentProgress(tablesDB, enrollmentRow));
    } catch (error) {
      console.error(
        `[RecomputeEnrollmentProgress] failed for enrollment ${enrollmentRow.$id}`,
        error instanceof Error ? error.message : error
      );
    }
  }

  return summaries;
}
