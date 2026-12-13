"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAuth, requireRole } from "@amarbhaiya/server/appwrite/auth";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import {
  listAllRows,
} from "@amarbhaiya/server/appwrite/row-pagination";
import { createAdminClient, createSessionClient } from "@amarbhaiya/server/appwrite/server";
import { sanitizeHtml } from "@amarbhaiya/server/lib/utils/sanitize";
import { writeAuditLog } from "@amarbhaiya/server/audit";
import { getActiveModerationBlock } from "@amarbhaiya/server/moderation-enforcement";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { createNotificationEntry } from "@/server/actions/notifications";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

// ── Schema ──────────────────────────────────────────────────────────────────

const createReplySchema = z.object({
  threadId: z.string().min(1, "Thread ID is required."),
  body: z.string().trim().min(3, "Reply must be at least 3 characters."),
});

const editReplySchema = z.object({
  replyId: z.string().min(1, "Reply ID is required."),
  body: z.string().trim().min(3, "Reply must be at least 3 characters.").max(10000),
});

const editThreadSchema = z.object({
  threadId: z.string().min(1, "Thread ID is required."),
  title: z.string().trim().min(6, "Title must be at least 6 characters.").max(300).optional(),
  body: z.string().trim().min(12, "Body must be at least 12 characters.").optional(),
});

// ── Types ───────────────────────────────────────────────────────────────────

export type ForumReply = {
  id: string;
  threadId: string;
  userId: string;
  userName: string;
  userRole: string;
  body: string;
  createdAt: string;
  isDeleted: boolean;
};

export type ForumThreadDetail = {
  id: string;
  title: string;
  body: string;
  category: string;
  categoryName: string;
  author: string;
  authorId: string;
  authorRole: string;
  pinned: boolean;
  locked: boolean;
  replyCount: number;
  createdAt: string;
};

async function getForumThreadRow(threadId: string): Promise<AnyRow | null> {
  const { tablesDB } = await createAdminClient();

  try {
    return (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: threadId,
    })) as AnyRow;
  } catch {
    return null;
  }
}

type AdminTablesDB = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];

/**
 * Best-effort moderation_actions row for community moderator actions
 * (ADM-03). The moderation action enum has no lock/unlock value, so thread
 * lock changes are recorded as `flag` rows with an explanatory reason.
 */
async function recordCommunityModerationAction(
  tablesDB: AdminTablesDB,
  input: {
    actorId: string;
    actorName: string;
    action: string;
    targetUserId: string;
    targetUserName: string;
    entityType: string;
    entityId: string;
    reason: string;
  }
): Promise<void> {
  try {
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.moderationActions,
      rowId: ID.unique(),
      data: {
        moderatorId: input.actorId,
        moderatorName: input.actorName,
        targetUserId: input.targetUserId,
        targetUserName: input.targetUserName,
        action: input.action,
        scope: "platform",
        reason: input.reason,
        duration: "",
        entityType: input.entityType,
        entityId: input.entityId,
        createdAt: new Date().toISOString(),
        revertedBy: "",
      },
    });
  } catch (error) {
    console.error(
      "[Community] Failed to record moderation action:",
      error instanceof Error ? error.message : error
    );
  }
}

async function syncForumThreadReplyMetadata(threadId: string): Promise<void> {
  const { tablesDB } = await createAdminClient();
  const thread = await getForumThreadRow(threadId);
  if (!thread) {
    return;
  }

  const replies = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.forumReplies,
    queries: [
      Query.equal("threadId", [threadId]),
      Query.equal("isDeleted", [false]),
      Query.orderDesc("$createdAt"),
      Query.limit(1),
    ],
  });

  const latestReply = replies.rows[0] as AnyRow | undefined;
  await tablesDB.updateRow({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.forumThreads,
    rowId: threadId,
    data: {
      replyCount: replies.total,
      lastReplyAt: String(
        latestReply?.createdAt
          ?? latestReply?.$createdAt
          ?? thread.createdAt
          ?? thread.$createdAt
          ?? new Date().toISOString()
      ),
    },
  });
}

// ── Create Reply ────────────────────────────────────────────────────────────

export async function createForumReplyAction(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireAuth();

  const parsed = createReplySchema.safeParse({
    threadId: String(formData.get("threadId") ?? ""),
    body: String(formData.get("body") ?? ""),
  });

  if (!parsed.success) return actionError("Invalid input: thread and body are required.");

  // Active mute/timeout enforcement (ADM-03).
  const moderationBlock = await getActiveModerationBlock(user.$id);
  if (moderationBlock) return actionError(moderationBlock);

  try {
    const { tablesDB } = await createSessionClient();
    const now = new Date().toISOString();

    const thread = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: parsed.data.threadId,
    })) as AnyRow;

    if (Boolean(thread.isLocked)) {
      return actionError("Thread is locked.");
    }

    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumReplies,
      rowId: ID.unique(),
      data: {
        threadId: parsed.data.threadId,
        userId: user.$id,
        userName: user.name,
        userRole: getUserRole(user),
        body: sanitizeHtml(parsed.data.body),
        createdAt: now,
        isDeleted: false,
      },
    });

    await syncForumThreadReplyMetadata(parsed.data.threadId);

    // LMS-10: notify the thread author (skip self-replies). Best-effort —
    // the reply is already saved, so a notification failure must not fail it.
    const threadAuthorId = String(thread.userId ?? "");
    if (threadAuthorId && threadAuthorId !== user.$id) {
      try {
        const { tablesDB: adminTablesDB } = await createAdminClient();
        await createNotificationEntry(
          {
            userId: threadAuthorId,
            type: "community_reply",
            title: "New reply to your discussion",
            body: `${user.name || "Someone"} replied: ${sanitizeHtml(parsed.data.body).slice(0, 160)}`,
            link: `/app/community/${parsed.data.threadId}`,
          },
          adminTablesDB
        );
      } catch (error) {
        console.error(
          "[Community] Failed to notify thread author:",
          error instanceof Error ? error.message : error
        );
      }
    }

    revalidatePath("/app/community");
    revalidatePath(`/app/community/${parsed.data.threadId}`);
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to create reply.");
  }
}

// ── Get Thread Detail ───────────────────────────────────────────────────────

export async function getForumThreadDetail(
  threadId: string
): Promise<ForumThreadDetail | null> {
  await requireAuth();
  const { tablesDB } = await createAdminClient();

  try {
    const thread = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: threadId,
    })) as AnyRow;

    // Get category name
    let categoryName = "General";
    try {
      const cat = (await tablesDB.getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumCategories,
        rowId: String(thread.forumCatId ?? ""),
      })) as AnyRow;
      categoryName = String(cat.name ?? "General");
    } catch {
      // Category not found
    }

    return {
      id: thread.$id,
      title: String(thread.title ?? ""),
      body: String(thread.body ?? ""),
      category: String(thread.forumCatId ?? ""),
      categoryName,
      author: String(thread.userName ?? "Anonymous"),
      authorId: String(thread.userId ?? ""),
      authorRole: String(thread.userRole ?? "student"),
      pinned: Boolean(thread.isPinned),
      locked: Boolean(thread.isLocked),
      replyCount: Number(thread.replyCount ?? 0),
      createdAt: String(thread.createdAt ?? ""),
    };
  } catch {
    return null;
  }
}

// ── Get Thread Replies ──────────────────────────────────────────────────────

export async function getForumThreadReplies(
  threadId: string
): Promise<ForumReply[]> {
  await requireAuth();
  const { tablesDB } = await createAdminClient();

  try {
    const rows = await listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.forumReplies, [
      Query.equal("threadId", [threadId]),
      Query.orderAsc("$createdAt"),
    ]);

    return rows.map((r) => {
      return {
        id: r.$id,
        threadId: String(r.threadId ?? ""),
        userId: String(r.userId ?? ""),
        userName: String(r.userName ?? "Anonymous"),
        userRole: String(r.userRole ?? "student"),
        body: String(r.body ?? ""),
        createdAt: String(r.createdAt ?? ""),
        isDeleted: Boolean(r.isDeleted),
      };
    });
  } catch {
    return [];
  }
}

// ── Delete Reply (Moderator) ────────────────────────────────────────────────

export async function deleteForumReplyAction(
  formData: FormData
): Promise<ActionResult> {
  const { user: actor } = await requireRole(["admin", "moderator"]);

  const replyId = String(formData.get("replyId") ?? "").trim();
  const threadId = String(formData.get("threadId") ?? "").trim();
  if (!replyId) return actionError("Reply ID is required.");

  const { tablesDB } = await createAdminClient();

  try {
    const reply = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumReplies,
      rowId: replyId,
    }).catch(() => null)) as AnyRow | null;
    if (!reply || Boolean(reply.isDeleted)) {
      return actionError("Reply not found or already deleted.");
    }

    const resolvedThreadId = String(reply.threadId ?? threadId);

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumReplies,
      rowId: replyId,
      data: {
        isDeleted: true,
        body: "[Removed by moderator]",
      },
    });

    await recordCommunityModerationAction(tablesDB, {
      actorId: actor.$id,
      actorName: actor.name,
      action: "delete_post",
      targetUserId: String(reply.userId ?? ""),
      targetUserName: String(reply.userName ?? ""),
      entityType: "forum_reply",
      entityId: replyId,
      reason:
        String(formData.get("reason") ?? "").trim() ||
        "Reply removed by moderator",
    });
    await writeAuditLog({
      actorId: actor.$id,
      actorName: actor.name,
      action: "community.reply_deleted",
      entity: "forum_reply",
      entityId: replyId,
      metadata: { threadId: resolvedThreadId },
    });

    await syncForumThreadReplyMetadata(resolvedThreadId);

    if (resolvedThreadId) {
      revalidatePath(`/app/community/${resolvedThreadId}`);
    }
    revalidatePath("/app/community");
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to delete reply.");
  }
}

// ── Lock Thread (Moderator) ─────────────────────────────────────────────────

export async function lockThreadAction(formData: FormData): Promise<ActionResult> {
  const { user: actor } = await requireRole(["admin", "moderator"]);

  const threadId = String(formData.get("threadId") ?? "").trim();
  if (!threadId) return actionError("Thread ID is required.");

  const { tablesDB } = await createAdminClient();

  try {
    const thread = await getForumThreadRow(threadId).catch(() => null);
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: threadId,
      data: { isLocked: true },
    });

    await recordCommunityModerationAction(tablesDB, {
      actorId: actor.$id,
      actorName: actor.name,
      action: "flag",
      targetUserId: String(thread?.userId ?? ""),
      targetUserName: String(thread?.userName ?? ""),
      entityType: "forum_thread",
      entityId: threadId,
      reason: "Thread locked by moderator",
    });
    await writeAuditLog({
      actorId: actor.$id,
      actorName: actor.name,
      action: "community.thread_locked",
      entity: "forum_thread",
      entityId: threadId,
    });

    revalidatePath(`/app/community/${threadId}`);
    revalidatePath("/app/community");
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to lock thread.");
  }
}

// ── Unlock Thread (Moderator) ───────────────────────────────────────────────

export async function unlockThreadAction(formData: FormData): Promise<ActionResult> {
  const { user: actor } = await requireRole(["admin", "moderator"]);

  const threadId = String(formData.get("threadId") ?? "").trim();
  if (!threadId) return actionError("Thread ID is required.");

  const { tablesDB } = await createAdminClient();

  try {
    const thread = await getForumThreadRow(threadId).catch(() => null);
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: threadId,
      data: { isLocked: false },
    });

    await recordCommunityModerationAction(tablesDB, {
      actorId: actor.$id,
      actorName: actor.name,
      action: "flag",
      targetUserId: String(thread?.userId ?? ""),
      targetUserName: String(thread?.userName ?? ""),
      entityType: "forum_thread",
      entityId: threadId,
      reason: "Thread unlocked by moderator",
    });
    await writeAuditLog({
      actorId: actor.$id,
      actorName: actor.name,
      action: "community.thread_unlocked",
      entity: "forum_thread",
      entityId: threadId,
    });

    revalidatePath(`/app/community/${threadId}`);
    revalidatePath("/app/community");
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to unlock thread.");
  }
}

// ── Edit Thread (owner, or admin/moderator) ─────────────────────────────────

export async function editForumThreadAction(formData: FormData): Promise<ActionResult> {
  const user = await requireAuth();

  const parsed = editThreadSchema.safeParse({
    threadId: String(formData.get("threadId") ?? ""),
    title: formData.has("title") ? String(formData.get("title") ?? "") : undefined,
    body: formData.has("body") ? String(formData.get("body") ?? "") : undefined,
  });
  if (!parsed.success) {
    return actionError(parsed.error.issues[0]?.message ?? "Invalid input.");
  }
  if (parsed.data.title === undefined && parsed.data.body === undefined) {
    return actionError("Nothing to update.");
  }

  const moderationBlock = await getActiveModerationBlock(user.$id);
  if (moderationBlock) return actionError(moderationBlock);

  try {
    const { tablesDB } = await createAdminClient();
    const thread = (await tablesDB
      .getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumThreads,
        rowId: parsed.data.threadId,
      })
      .catch(() => null)) as AnyRow | null;
    if (!thread) return actionError("Thread not found.");

    const role = getUserRole(user);
    const isStaff = role === "admin" || role === "moderator";
    if (String(thread.userId ?? "") !== user.$id && !isStaff) {
      return actionError("You can only edit your own thread.");
    }

    const data: Record<string, unknown> = {};
    if (parsed.data.title !== undefined) data.title = sanitizeHtml(parsed.data.title);
    if (parsed.data.body !== undefined) data.body = sanitizeHtml(parsed.data.body);

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: parsed.data.threadId,
      data,
    });

    await writeAuditLog({
      actorId: user.$id,
      actorName: user.name,
      action: "community.thread_edited",
      entity: "forum_thread",
      entityId: parsed.data.threadId,
    });

    revalidatePath(`/app/community/${parsed.data.threadId}`);
    revalidatePath("/app/community");
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to edit thread.");
  }
}

// ── Delete Thread (owner, or admin/moderator) ───────────────────────────────
// forum_threads has no isDeleted column, so this is a hard delete of the
// thread row plus its replies (admin client, after the ownership check).

export async function deleteForumThreadAction(formData: FormData): Promise<ActionResult> {
  const user = await requireAuth();

  const threadId = String(formData.get("threadId") ?? "").trim();
  if (!threadId) return actionError("Thread ID is required.");

  try {
    const { tablesDB } = await createAdminClient();
    const thread = (await tablesDB
      .getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumThreads,
        rowId: threadId,
      })
      .catch(() => null)) as AnyRow | null;
    if (!thread) return actionError("Thread not found.");

    const role = getUserRole(user);
    const isStaff = role === "admin" || role === "moderator";
    const isOwner = String(thread.userId ?? "") === user.$id;
    if (!isOwner && !isStaff) {
      return actionError("You can only delete your own thread.");
    }

    const replies = await listAllRows<AnyRow>(
      tablesDB,
      APPWRITE_CONFIG.tables.forumReplies,
      [Query.equal("threadId", [threadId])]
    );
    for (const reply of replies) {
      await tablesDB.deleteRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumReplies,
        rowId: reply.$id,
      });
    }

    await tablesDB.deleteRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumThreads,
      rowId: threadId,
    });

    if (!isOwner && isStaff) {
      await recordCommunityModerationAction(tablesDB, {
        actorId: user.$id,
        actorName: user.name,
        action: "delete_post",
        targetUserId: String(thread.userId ?? ""),
        targetUserName: String(thread.userName ?? ""),
        entityType: "forum_thread",
        entityId: threadId,
        reason: "Thread removed by moderator",
      });
    }
    await writeAuditLog({
      actorId: user.$id,
      actorName: user.name,
      action: "community.thread_deleted",
      entity: "forum_thread",
      entityId: threadId,
    });

    revalidatePath("/app/community");
    revalidatePath("/moderator/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to delete thread.");
  }
}

// ── Edit Reply (own only) ───────────────────────────────────────────────────
// forum_replies has no editedAt column, so only the body is updated.

export async function editForumReplyAction(formData: FormData): Promise<ActionResult> {
  const user = await requireAuth();

  const parsed = editReplySchema.safeParse({
    replyId: String(formData.get("replyId") ?? ""),
    body: String(formData.get("body") ?? ""),
  });
  if (!parsed.success) {
    return actionError(parsed.error.issues[0]?.message ?? "Invalid input.");
  }

  const moderationBlock = await getActiveModerationBlock(user.$id);
  if (moderationBlock) return actionError(moderationBlock);

  try {
    const { tablesDB } = await createAdminClient();
    const reply = (await tablesDB
      .getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumReplies,
        rowId: parsed.data.replyId,
      })
      .catch(() => null)) as AnyRow | null;
    if (!reply || Boolean(reply.isDeleted)) {
      return actionError("Reply not found or already deleted.");
    }
    if (String(reply.userId ?? "") !== user.$id) {
      return actionError("You can only edit your own reply.");
    }

    const threadId = String(reply.threadId ?? "");
    if (threadId) {
      const thread = await getForumThreadRow(threadId);
      if (thread && Boolean(thread.isLocked)) {
        return actionError("Thread is locked.");
      }
    }

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumReplies,
      rowId: parsed.data.replyId,
      data: { body: sanitizeHtml(parsed.data.body) },
    });

    if (threadId) revalidatePath(`/app/community/${threadId}`);
    revalidatePath("/app/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to edit reply.");
  }
}

// ── Delete Own Reply (owner soft-delete) ────────────────────────────────────
// deleteForumReplyAction above stays the admin/moderator path; this is the
// author's own-thread path (soft delete via isDeleted, like the mod path).

export async function deleteOwnForumReplyAction(formData: FormData): Promise<ActionResult> {
  const user = await requireAuth();

  const replyId = String(formData.get("replyId") ?? "").trim();
  if (!replyId) return actionError("Reply ID is required.");

  try {
    const { tablesDB } = await createAdminClient();
    const reply = (await tablesDB
      .getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumReplies,
        rowId: replyId,
      })
      .catch(() => null)) as AnyRow | null;
    if (!reply || Boolean(reply.isDeleted)) {
      return actionError("Reply not found or already deleted.");
    }
    if (String(reply.userId ?? "") !== user.$id) {
      return actionError("You can only delete your own reply.");
    }

    const threadId = String(reply.threadId ?? String(formData.get("threadId") ?? ""));

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.forumReplies,
      rowId: replyId,
      data: { isDeleted: true, body: "[Removed]" },
    });

    await writeAuditLog({
      actorId: user.$id,
      actorName: user.name,
      action: "community.reply_deleted_by_owner",
      entity: "forum_reply",
      entityId: replyId,
      metadata: { threadId },
    });

    if (threadId) await syncForumThreadReplyMetadata(threadId);

    if (threadId) revalidatePath(`/app/community/${threadId}`);
    revalidatePath("/app/community");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to delete reply.");
  }
}
