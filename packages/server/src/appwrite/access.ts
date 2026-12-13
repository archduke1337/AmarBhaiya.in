import { Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { isActiveEnrollmentRow } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { Role } from "@amarbhaiya/server/lib/utils/constants";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

async function getRowById(tableId: string, rowId: string): Promise<AnyRow | null> {
  const { tablesDB } = await createAdminClient();

  try {
    return (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId,
      rowId,
    })) as AnyRow;
  } catch {
    return null;
  }
}

export async function getCourseRow(courseId: string): Promise<AnyRow | null> {
  return getRowById(APPWRITE_CONFIG.tables.courses, courseId);
}

export async function getLessonRow(lessonId: string): Promise<AnyRow | null> {
  return getRowById(APPWRITE_CONFIG.tables.lessons, lessonId);
}

export async function userCanManageLesson(
  lessonId: string,
  role: Role,
  userId: string
): Promise<{ lesson: AnyRow; course: AnyRow } | null> {
  const lesson = await getLessonRow(lessonId);
  if (!lesson) {
    return null;
  }

  const course = await userCanManageCourse(String(lesson.courseId ?? ""), role, userId);
  if (!course) {
    return null;
  }

  return { lesson, course };
}

export async function userCanManageCourse(
  courseId: string,
  role: Role,
  userId: string
): Promise<AnyRow | null> {
  const course = await getCourseRow(courseId);
  if (!course) {
    return null;
  }

  if (role === "admin") {
    return course;
  }

  return String(course.instructorId ?? "") === userId ? course : null;
}

export async function userCanManageResource(
  resourceId: string,
  role: Role,
  userId: string
): Promise<AnyRow | null> {
  const resource = await getRowById(APPWRITE_CONFIG.tables.standaloneResources, resourceId);
  if (!resource) {
    return null;
  }

  if (role === "admin") {
    return resource;
  }

  return String(resource.instructorId ?? "") === userId ? resource : null;
}

export async function userCanManageCourseResource(
  resourceId: string,
  role: Role,
  userId: string
): Promise<{ resource: AnyRow; lesson: AnyRow; course: AnyRow } | null> {
  const resource = await getRowById(APPWRITE_CONFIG.tables.resources, resourceId);
  if (!resource) {
    return null;
  }

  const lessonId = String(resource.lessonId ?? "");
  if (!lessonId) {
    return null;
  }

  const lessonContext = await userCanManageLesson(lessonId, role, userId);
  if (!lessonContext) {
    return null;
  }

  return {
    resource,
    lesson: lessonContext.lesson,
    course: lessonContext.course,
  };
}

export type CourseEntitlement = {
  /** User may open the (optionally lesson-scoped) content. */
  canAccess: boolean;
  /**
   * User may record lesson completion. Excludes preview-only access:
   * free course, qualifying enrollment, or (for subscription courses)
   * an active subscription / legacy paid enrollment.
   */
  canComplete: boolean;
  hasActiveEnrollment: boolean;
  hasActiveSubscription: boolean;
  isFreeCourse: boolean;
  isPreviewLesson: boolean;
};

const DENIED_ENTITLEMENT: CourseEntitlement = {
  canAccess: false,
  canComplete: false,
  hasActiveEnrollment: false,
  hasActiveSubscription: false,
  isFreeCourse: false,
  isPreviewLesson: false,
};

/**
 * Single source of truth for course entitlement (LMS-01).
 *
 * Access model rules:
 * - "free": anyone authenticated can access and complete.
 * - "paid": requires an active enrollment row.
 * - "subscription": requires an active subscription OR a legacy paid
 *   enrollment (enrollment.accessModel === "paid" with a paymentId),
 *   for users who bought in before the subscription model. A plain
 *   active enrollment row alone does NOT qualify for subscription
 *   courses.
 * - Preview lessons (isFree / isFreePreview on the lesson) grant
 *   `canAccess` only, never `canComplete`.
 */
export async function resolveEntitlement({
  courseId,
  userId,
  lessonId,
}: {
  courseId: string;
  userId: string;
  lessonId?: string;
}): Promise<CourseEntitlement> {
  const course = await getCourseRow(courseId);
  if (!course) {
    return { ...DENIED_ENTITLEMENT };
  }

  // Fail-closed (AUTH-07): only an explicit `isPublished === true` grants
  // access. Legacy rows missing the flag are treated as unpublished —
  // they need a backfill to `isPublished: true` to become visible again.
  if (course.isPublished !== true) {
    return { ...DENIED_ENTITLEMENT };
  }

  let lesson: AnyRow | null = null;
  if (lessonId) {
    lesson = await getLessonRow(lessonId);
    if (!lesson || String(lesson.courseId ?? "") !== courseId) {
      return { ...DENIED_ENTITLEMENT };
    }
  }

  const accessModel = String(course.accessModel ?? "free");
  const isFreeCourse = accessModel === "free";
  const isPreviewLesson = lesson
    ? Boolean(lesson.isFree) || Boolean(lesson.isFreePreview)
    : false;

  const { tablesDB } = await createAdminClient();

  let hasActiveEnrollment = false;
  let hasLegacyPaidEnrollment = false;
  try {
    const enrollments = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.enrollments,
      queries: [
        Query.equal("courseId", [courseId]),
        Query.equal("userId", [userId]),
        Query.limit(10),
      ],
    });

    hasActiveEnrollment = enrollments.rows.some((row) =>
      isActiveEnrollmentRow(row as AnyRow)
    );
    hasLegacyPaidEnrollment = enrollments.rows.some((row) => {
      const candidate = row as AnyRow;
      return (
        isActiveEnrollmentRow(candidate) &&
        // "paid" (current writers) or legacy "subscription" rows that carry a
        // real paymentId (pre-PAY-06 writers) — both prove a completed purchase.
        (String(candidate.accessModel ?? "") === "paid" ||
          String(candidate.accessModel ?? "") === "subscription") &&
        String(candidate.paymentId ?? "").trim().length > 0
      );
    });
  } catch {
    // Continue to public-access checks below.
  }

  let hasActiveSubscription = false;
  if (accessModel === "subscription") {
    try {
      const subs = await tablesDB.listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.subscriptions,
        queries: [
          Query.equal("userId", [userId]),
          Query.equal("status", ["active"]),
          Query.limit(10),
        ],
      });
      hasActiveSubscription = subs.rows.some((row) => {
        const r = row as AnyRow;
        if (String(r.status ?? "") !== "active") return false;
        if (!r.endDate) return true;
        const end = new Date(String(r.endDate));
        return !Number.isNaN(end.getTime()) && end > new Date();
      });
    } catch {
      // fall through to lesson preview check
    }
  }

  const hasQualifyingEnrollment =
    accessModel === "subscription"
      ? hasActiveSubscription || hasLegacyPaidEnrollment
      : hasActiveEnrollment;

  const canComplete = isFreeCourse || hasQualifyingEnrollment;
  const canAccess = canComplete || isPreviewLesson;

  return {
    canAccess,
    canComplete,
    hasActiveEnrollment,
    hasActiveSubscription,
    isFreeCourse,
    isPreviewLesson,
  };
}

export async function userHasCourseAccess({
  courseId,
  userId,
  lessonId,
}: {
  courseId: string;
  userId: string;
  lessonId?: string;
}): Promise<boolean> {
  const entitlement = await resolveEntitlement({ courseId, userId, lessonId });
  return entitlement.canAccess;
}
