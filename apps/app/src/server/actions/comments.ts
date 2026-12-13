"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { getCourseRow, getLessonRow, userHasCourseAccess } from "@amarbhaiya/server/appwrite/access";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { sanitizeHtml } from "@amarbhaiya/server/lib/utils/sanitize";
import { checkRateLimit } from "@amarbhaiya/server/rate-limiter";
import { revalidateEach } from "@/lib/utils/revalidate";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

export type DiscussionComment = {
  id: string;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
  isPinned: boolean;
};

export type LessonComment = DiscussionComment;
export type CourseComment = DiscussionComment;

// LMS-10: server-side comment bounds (20 creations/min/user).
const MAX_COMMENT_LENGTH = 1000;
const COMMENT_RATE_LIMIT = 20;

async function checkCommentRateLimit(userId: string): Promise<boolean> {
  const rateLimit = await checkRateLimit(`comment-create:${userId}`, COMMENT_RATE_LIMIT);
  return rateLimit.allowed;
}

function mapCommentRow(row: AnyRow): DiscussionComment {
  return {
    id: row.$id,
    userName: String(row.userName ?? "Anonymous"),
    userRole: String(row.userRole ?? "student"),
    text: String(row.text ?? ""),
    createdAt: String(row.createdAt ?? row.$createdAt ?? ""),
    isPinned: Boolean(row.isPinned),
  };
}

async function createComment({
  userId,
  userName,
  userRole,
  courseId,
  lessonId,
  text,
}: {
  userId: string;
  userName: string;
  userRole: string;
  courseId: string;
  lessonId: string;
  text: string;
}) {
  const { tablesDB } = await createAdminClient();

  await tablesDB.createRow({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.courseComments,
    rowId: ID.unique(),
    data: {
      lessonId,
      courseId,
      userId,
      userName,
      userRole,
      text,
      parentId: "",
      createdAt: new Date().toISOString(),
      isPinned: false,
      isDeleted: false,
      likes: 0,
    },
  });
}

async function listComments(queries: string[]): Promise<DiscussionComment[]> {
  const { tablesDB } = await createAdminClient();

  try {
    const rows: AnyRow[] = [];
    let offset = 0;

    while (true) {
      const result = await tablesDB.listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.courseComments,
        queries: [...queries, Query.limit(500), Query.offset(offset)],
      });

      rows.push(...(result.rows as AnyRow[]));

      if (result.rows.length < 500) {
        break;
      }

      offset += result.rows.length;
    }

    return rows.map(mapCommentRow);
  } catch {
    return [];
  }
}

// ── Post Comment ────────────────────────────────────────────────────────────

export async function postLessonCommentAction(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireAuth();
  const lessonId = String(formData.get("lessonId") ?? "");
  const courseId = String(formData.get("courseId") ?? "");
  let text = String(formData.get("text") ?? "").trim();

  if (!lessonId || !courseId || !text) return actionError("Missing required fields.");
  if (text.length > MAX_COMMENT_LENGTH)
    return actionError(`Comment must be at most ${MAX_COMMENT_LENGTH} characters.`);
  if (!(await checkCommentRateLimit(user.$id)))
    return actionError("You are posting too quickly. Please wait a moment.");
  if (!(await userHasCourseAccess({ courseId, userId: user.$id, lessonId })))
    return actionError("You do not have access to this course.");

  text = sanitizeHtml(text);

  try {
    await createComment({
      userId: user.$id,
      userName: user.name || "Anonymous",
      userRole: getUserRole(user),
      courseId,
      lessonId,
      text,
    });

    revalidatePath(`/app/learn/${courseId}/${lessonId}`);
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to post comment.");
  }
}

// ── Get Lesson Comments ─────────────────────────────────────────────────────

export async function getLessonComments(
  lessonId: string
): Promise<LessonComment[]> {
  const user = await requireAuth();
  const lesson = await getLessonRow(lessonId);
  const courseId = String(lesson?.courseId ?? "");
  if (!courseId || !(await userHasCourseAccess({ courseId, userId: user.$id, lessonId }))) {
    return [];
  }

  return listComments([
    Query.equal("lessonId", [lessonId]),
    Query.equal("isDeleted", [false]),
    Query.orderDesc("$createdAt"),
  ]);
}

export async function postCourseCommentAction(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireAuth();
  const courseId = String(formData.get("courseId") ?? "");
  let text = String(formData.get("text") ?? "").trim();

  if (!courseId || !text) return actionError("Missing required fields.");
  if (text.length > MAX_COMMENT_LENGTH)
    return actionError(`Comment must be at most ${MAX_COMMENT_LENGTH} characters.`);
  if (!(await checkCommentRateLimit(user.$id)))
    return actionError("You are posting too quickly. Please wait a moment.");
  if (!(await userHasCourseAccess({ courseId, userId: user.$id })))
    return actionError("You do not have access to this course.");

  text = sanitizeHtml(text);

  try {
    await createComment({
      userId: user.$id,
      userName: user.name || "Anonymous",
      userRole: getUserRole(user),
      courseId,
      lessonId: "",
      text,
    });

    const course = await getCourseRow(courseId);
    revalidateEach(
      getCourseDetailPaths(courseId, typeof course?.slug === "string" ? course.slug : "")
    );
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to post course comment.");
  }
}

export async function getCourseComments(
  courseId: string
): Promise<CourseComment[]> {
  const user = await requireAuth();
  if (!(await userHasCourseAccess({ courseId, userId: user.$id }))) {
    return [];
  }

  return listComments([
    Query.equal("courseId", [courseId]),
    Query.equal("lessonId", [""]),
    Query.equal("isDeleted", [false]),
    Query.orderDesc("$createdAt"),
  ]);
}
