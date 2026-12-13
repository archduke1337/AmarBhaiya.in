"use server";

import { revalidatePath } from "next/cache";
import { Query } from "node-appwrite";
import { z } from "zod";

import { assignRole, requireRole } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { getCourseRow, userCanManageCourse } from "@amarbhaiya/server/appwrite/access";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { parseLineSeparatedList } from "@/lib/utils/form-lists";
import { parseBoolean, parseInteger } from "@/lib/utils/form-parsers";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { revalidateEach } from "@/lib/utils/revalidate";
import { writeAuditLog } from "@amarbhaiya/server/audit";

const roleEnum = z.enum(["admin", "instructor", "moderator", "student"]);

const updateUserRoleSchema = z.object({
  userId: z.string().min(1),
  role: roleEnum,
});

const setUserStatusSchema = z.object({
  userId: z.string().min(1),
  blocked: z.boolean(),
});

const revokeUserSessionsSchema = z.object({
  userId: z.string().min(1),
});

const updateCourseVisibilitySchema = z.object({
  courseId: z.string().min(1),
  isPublished: z.boolean(),
  isFeatured: z.boolean().optional(),
});

const updateInstructorCourseSchema = z.object({
  courseId: z.string().min(1),
  title: z.string().trim().min(6),
  shortDescription: z.string().trim().min(12),
  accessModel: z.enum(["free", "paid", "subscription"]),
  price: z.number().int().min(0),
  isPublished: z.boolean(),
  requirements: z.array(z.string().trim().min(1)).default([]),
  whatYouLearn: z.array(z.string().trim().min(1)).default([]),
});

/**
 * Server-side publish blockers (ADM-02): a course may only go live when it
 * has a thumbnail, at least one module, at least one lesson, and at least
 * one lesson with an uploaded video. Mirrors the client-side
 * buildInstructorCourseHealth checks in dashboard-data/internal.ts.
 */
async function getCoursePublishBlockers(
  courseId: string,
  course: Record<string, unknown>
): Promise<string[]> {
  const blockers: string[] = [];
  const hasThumbnail =
    (typeof course.thumbnailFileId === "string" && course.thumbnailFileId.length > 0) ||
    (typeof course.thumbnailId === "string" && course.thumbnailId.length > 0);
  if (!hasThumbnail) blockers.push("Add a course thumbnail");

  const { tablesDB } = await createAdminClient();
  const modulesResult = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.modules,
    queries: [Query.equal("courseId", [courseId]), Query.limit(1)],
  });

  if (modulesResult.total === 0) blockers.push("Create at least one module");

  // Page through lessons until one with a video is found (courses can have
  // >100 lessons; a fixed first-page scan would false-block publishing).
  const pageSize = 100;
  let offset = 0;
  let totalLessons = 0;
  let hasLessonWithVideo = false;
  while (!hasLessonWithVideo) {
    const lessonsResult = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.lessons,
      queries: [
        Query.equal("courseId", [courseId]),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
    });
    totalLessons = lessonsResult.total;
    const lessonRows = lessonsResult.rows as Array<Record<string, unknown>>;
    hasLessonWithVideo = lessonRows.some(
      (lesson) => typeof lesson.videoFileId === "string" && lesson.videoFileId.length > 0
    );
    offset += lessonRows.length;
    if (lessonRows.length < pageSize || offset >= totalLessons) break;
  }

  if (totalLessons === 0) {
    blockers.push("Add at least one lesson");
  } else if (!hasLessonWithVideo) {
    blockers.push("Upload a video for at least one lesson");
  }

  return blockers;
}

/**
 * Count users carrying the `admin` label by paging users.list
 * (ADM-08) — labels are not server-filterable, so collect every page
 * (page size 100, same pattern as dashboard-data/admin getAdminUsers).
 */
async function countAdminUsers(
  users: Awaited<ReturnType<typeof createAdminClient>>["users"]
): Promise<number> {
  const pageSize = 100;
  let offset = 0;
  let adminCount = 0;

  while (true) {
    const page = await users.list({
      queries: [
        Query.orderDesc("registration"),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
    });
    adminCount += page.users.filter((u) => u.labels?.includes("admin")).length;
    if (page.users.length < pageSize) break;
    offset += page.users.length;
  }

  return adminCount;
}

function revalidateHomeContentPaths(): void {
  revalidatePath("/");
  revalidatePath("/courses");
  revalidatePath("/api/content/home");
}

function revalidateCourseEditorPaths(courseId: string): void {
  revalidatePath("/instructor");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  revalidatePath(`/instructor/courses/${courseId}/curriculum`);
  revalidatePath("/admin/courses");
}

function revalidateCourseAudiencePaths(courseId: string, slug?: string): void {
  revalidatePath("/app/courses");
  revalidatePath("/app/dashboard");
  revalidateHomeContentPaths();
  revalidateEach(getCourseDetailPaths(courseId, slug));
}

export async function updateUserRoleAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const parsed = updateUserRoleSchema.safeParse({
    userId: String(formData.get("userId") ?? ""),
    role: String(formData.get("role") ?? ""),
  });

  if (!parsed.success) {
    return actionError("Invalid input: userId and role are required");
  }

  // Prevent self-demotion and last-admin lockout
  if (parsed.data.userId === caller.$id && parsed.data.role !== "admin") {
    return actionError("You cannot remove your own admin role.");
  }

  if (parsed.data.role !== "admin") {
    try {
      const { users } = await createAdminClient();
      const target = await users.get({ userId: parsed.data.userId }).catch(() => null);
      if (target?.labels?.includes("admin")) {
        // Paginated admin count (ADM-08). Fail closed: if the count cannot
        // be verified, refuse the demotion rather than risk last-admin
        // lockout — the caller can simply retry.
        let adminCount: number;
        try {
          adminCount = await countAdminUsers(users);
        } catch (error) {
          console.error(
            "[Admin] Failed to count admins before demotion:",
            error instanceof Error ? error.message : error
          );
          return actionError("Could not verify the admin count. Please try again.");
        }
        if (adminCount <= 1) {
          return actionError("Cannot demote the last admin.");
        }
      }
    } catch {
      // proceed to assignRole - error will surface there
    }
  }

  // assignRole writes the audit row (user.role_assigned) — single entry only.
  await assignRole(parsed.data.userId, parsed.data.role);

  revalidatePath("/admin/users");

  return actionSuccess();
}

/**
 * ADM-12: block or unblock a user via Appwrite `users.updateStatus`
 * (verified present in the installed node-appwrite 23.x SDK:
 * `updateStatus({ userId, status })`, status true = active, false = blocked).
 * Admins cannot block themselves or the last remaining admin.
 */
export async function setUserStatusAction(
  formData: FormData
): Promise<ActionResult<string>> {
  const { user: caller } = await requireRole(["admin"]);

  const rawStatus = String(formData.get("status") ?? "").trim().toLowerCase();
  const blocked =
    rawStatus === "blocked" || rawStatus === "false"
      ? true
      : rawStatus === "active" || rawStatus === "true"
        ? false
        : null;
  if (blocked === null) {
    return actionError('Invalid input: status must be "active" or "blocked".');
  }

  const parsed = setUserStatusSchema.safeParse({
    userId: String(formData.get("userId") ?? ""),
    blocked,
  });

  if (!parsed.success) {
    return actionError("Invalid input: userId is required.");
  }

  const { userId } = parsed.data;

  if (blocked && userId === caller.$id) {
    return actionError("You cannot block your own account.");
  }

  const { users } = await createAdminClient();
  const target = await users.get({ userId }).catch(() => null);
  if (!target) {
    return actionError("User not found.");
  }

  if (blocked && target.labels?.includes("admin")) {
    // Fail closed like updateUserRoleAction: refusing to block when the
    // admin count cannot be verified avoids last-admin lockout.
    let adminCount: number;
    try {
      adminCount = await countAdminUsers(users);
    } catch (error) {
      console.error(
        "[Admin] Failed to count admins before blocking:",
        error instanceof Error ? error.message : error
      );
      return actionError("Could not verify the admin count. Please try again.");
    }
    if (adminCount <= 1) {
      return actionError("Cannot block the last admin.");
    }
  }

  try {
    await users.updateStatus({ userId, status: !blocked });
  } catch (error) {
    console.error(
      "[Admin] Failed to update user status:",
      error instanceof Error ? error.message : error
    );
    return actionError("Failed to update user status.");
  }

  await writeAuditLog({
    actorId: caller.$id,
    actorName: caller.name,
    action: blocked ? "user.blocked" : "user.unblocked",
    entity: "user",
    entityId: userId,
    metadata: {
      status: blocked ? "blocked" : "active",
      previousStatus: target.status ? "active" : "blocked",
    },
  });

  revalidatePath("/admin/users");

  return actionSuccess(blocked ? "User blocked." : "User unblocked.");
}

/**
 * ADM-12: force logout — revoke every session for a user via Appwrite
 * `users.deleteSessions` (verified present in node-appwrite 23.x:
 * `deleteSessions({ userId })`). Admins cannot revoke their own sessions.
 */
export async function revokeUserSessionsAction(
  formData: FormData
): Promise<ActionResult<string>> {
  const { user: caller } = await requireRole(["admin"]);

  const parsed = revokeUserSessionsSchema.safeParse({
    userId: String(formData.get("userId") ?? ""),
  });

  if (!parsed.success) {
    return actionError("Invalid input: userId is required.");
  }

  const { userId } = parsed.data;

  if (userId === caller.$id) {
    return actionError("You cannot revoke your own sessions.");
  }

  const { users } = await createAdminClient();
  const target = await users.get({ userId }).catch(() => null);
  if (!target) {
    return actionError("User not found.");
  }

  try {
    await users.deleteSessions({ userId });
  } catch (error) {
    console.error(
      "[Admin] Failed to revoke user sessions:",
      error instanceof Error ? error.message : error
    );
    return actionError("Failed to revoke user sessions.");
  }

  await writeAuditLog({
    actorId: caller.$id,
    actorName: caller.name,
    action: "user.sessions_revoked",
    entity: "user",
    entityId: userId,
    metadata: { targetName: target.name || "" },
  });

  revalidatePath("/admin/users");

  return actionSuccess("All sessions revoked for this user.");
}

export async function updateCourseVisibilityAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const hasIsFeatured = formData.get("isFeatured") !== null;
  const parsed = updateCourseVisibilitySchema.safeParse({
    courseId: String(formData.get("courseId") ?? ""),
    isPublished: parseBoolean(formData.get("isPublished"), false),
    isFeatured: hasIsFeatured ? parseBoolean(formData.get("isFeatured"), false) : undefined,
  });

  if (!parsed.success) {
    return actionError("Invalid input: courseId and isPublished are required");
  }

  const course = await getCourseRow(parsed.data.courseId);
  if (!course) {
    return actionError("Course not found");
  }

  if (parsed.data.isPublished) {
    const blockers = await getCoursePublishBlockers(parsed.data.courseId, course).catch(() => [
      "Could not verify publish requirements — try again",
    ]);
    if (blockers.length > 0) {
      return actionError(`Cannot publish this course yet: ${blockers.join("; ")}`);
    }
  }

  const nextIsFeatured = hasIsFeatured ? parsed.data.isFeatured : Boolean(course.isFeatured);

  try {
    const { tablesDB } = await createAdminClient();

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.courses,
      rowId: parsed.data.courseId,
      data: {
        isPublished: parsed.data.isPublished,
        isFeatured: nextIsFeatured,
      },
    });

    await writeAuditLog({
      actorId: caller.$id,
      actorName: caller.name,
      action: "course.visibility_updated",
      entity: "course",
      entityId: parsed.data.courseId,
      metadata: {
        isPublished: parsed.data.isPublished,
        isFeatured: nextIsFeatured,
      },
    });

    revalidatePath("/app/courses");
    revalidatePath("/app/dashboard");
    revalidatePath("/admin/courses");
    revalidatePath("/admin");
    revalidatePath("/instructor");
    revalidateHomeContentPaths();
    revalidateEach(getCourseDetailPaths(parsed.data.courseId, String(course.slug ?? "")));

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to update course visibility."
    );
    return actionError("Failed to update course visibility.");
  }
}

export async function updateInstructorCourseAction(formData: FormData): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const parsed = updateInstructorCourseSchema.safeParse({
    courseId: String(formData.get("courseId") ?? ""),
    title: String(formData.get("title") ?? ""),
    shortDescription: String(formData.get("shortDescription") ?? ""),
    accessModel: String(formData.get("accessModel") ?? "free"),
    price: parseInteger(formData.get("price"), 0),
    isPublished: parseBoolean(formData.get("isPublished"), false),
    requirements: parseLineSeparatedList(formData.get("requirements")),
    whatYouLearn: parseLineSeparatedList(formData.get("whatYouLearn")),
  });

  if (!parsed.success) {
    return actionError("Invalid input: title (min 6 chars) and shortDescription (min 12 chars) are required");
  }

  const course = await userCanManageCourse(parsed.data.courseId, role, user.$id);
  if (!course) {
    return actionError("Course not found or you do not have permission to edit it");
  }

  if (parsed.data.isPublished) {
    const blockers = await getCoursePublishBlockers(parsed.data.courseId, course).catch(() => [
      "Could not verify publish requirements — try again",
    ]);
    if (blockers.length > 0) {
      return actionError(`Cannot publish this course yet: ${blockers.join("; ")}`);
    }
  }

  try {
    const { tablesDB } = await createAdminClient();

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.courses,
      rowId: parsed.data.courseId,
      data: {
        title: parsed.data.title,
        description: parsed.data.shortDescription,
        shortDescription: parsed.data.shortDescription,
        accessModel: parsed.data.accessModel,
        price: parsed.data.accessModel === "free" ? 0 : parsed.data.price,
        isPublished: parsed.data.isPublished,
        requirements: parsed.data.requirements,
        whatYouLearn: parsed.data.whatYouLearn,
      },
    });

    revalidateCourseEditorPaths(parsed.data.courseId);
    revalidatePath("/admin/courses");
    revalidateCourseAudiencePaths(parsed.data.courseId, String(course.slug ?? ""));

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to update course."
    );
    return actionError("Failed to update course.");
  }
}
