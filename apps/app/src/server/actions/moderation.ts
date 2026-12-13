"use server";

import { ID } from "node-appwrite";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireRole } from "@amarbhaiya/server/appwrite/auth";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { writeAuditLog } from "@amarbhaiya/server/audit";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";

const applyModerationSchema = z.object({
  targetUserId: z.string().trim().min(1),
  targetUserName: z.string().trim().optional(),
  action: z.enum([
    "warn",
    "mute",
    "timeout",
    "delete_post",
    "pin",
    "unpin",
    "remove_from_chat",
    "flag",
  ]),
  scope: z.enum(["course", "platform"]),
  reason: z.string().trim().min(3),
  duration: z.string().trim().regex(/^(\d+[smhd]|\d+\s*(seconds?|minutes?|hours?|days?))$/i, "Duration must be like '48h', '30m', '7d'").optional(),
  entityType: z.string().trim().optional(),
  entityId: z.string().trim().optional(),
});

const resolveModerationSchema = z.object({
  actionId: z.string().trim().min(1),
});

export async function applyModerationAction(formData: FormData): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "moderator"]);

  const parsed = applyModerationSchema.safeParse({
    targetUserId: String(formData.get("targetUserId") ?? ""),
    targetUserName: String(formData.get("targetUserName") ?? "") || undefined,
    action: String(formData.get("action") ?? "warn"),
    scope: String(formData.get("scope") ?? "platform"),
    reason: String(formData.get("reason") ?? ""),
    duration: String(formData.get("duration") ?? "") || undefined,
    entityType: String(formData.get("entityType") ?? "") || undefined,
    entityId: String(formData.get("entityId") ?? "") || undefined,
  });

  if (!parsed.success) {
    return actionError("Invalid input: targetUserId and reason are required");
  }

  if (parsed.data.targetUserId === user.$id) {
    return actionError("You cannot moderate yourself");
  }

  const entityType = parsed.data.entityType;
  const entityId = parsed.data.entityId;
  const isThreadAction =
    typeof entityType === "string" &&
    entityType.toLowerCase().includes("thread") &&
    typeof entityId === "string" &&
    entityId.length > 0;

  if ((parsed.data.action === "pin" || parsed.data.action === "unpin") && !isThreadAction) {
    return actionError("Pin/unpin action requires a valid thread entity");
  }

  const { tablesDB, users } = await createAdminClient();

  let targetUserName = parsed.data.targetUserName || parsed.data.targetUserId;
  let targetRole: ReturnType<typeof getUserRole> | null = null;
  try {
    const targetUser = await users.get({ userId: parsed.data.targetUserId });
    targetUserName = targetUser.name || targetUser.email || targetUserName;
    targetRole = getUserRole(targetUser);
  } catch {
    // Fall back to the submitted display name when the user record is unavailable.
  }

  // Hierarchy (ADM-03): moderators may not act on admins or instructors;
  // admins may act on anyone. If a moderator's target role cannot be
  // verified, fail closed instead of guessing.
  if (role === "moderator") {
    if (!targetRole) {
      return actionError("Unable to verify the target user's role.");
    }
    if (targetRole === "admin" || targetRole === "instructor") {
      return actionError("Moderators cannot moderate admins or instructors.");
    }
  }

  let createdModerationActionId = "";
  try {
    const createdAction = await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.moderationActions,
      rowId: ID.unique(),
      data: {
        moderatorId: user.$id,
        moderatorName: user.name,
        targetUserId: parsed.data.targetUserId,
        targetUserName,
        action: parsed.data.action,
        scope: parsed.data.scope,
        reason: parsed.data.reason,
        duration: parsed.data.duration || "",
        entityType: parsed.data.entityType || "",
        entityId: parsed.data.entityId || "",
        createdAt: new Date().toISOString(),
        revertedBy: "",
      },
    });
    createdModerationActionId = createdAction.$id;
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to apply moderation action."
    );
    return actionError("Failed to apply moderation action.");
  }

  if (isThreadAction && (parsed.data.action === "pin" || parsed.data.action === "unpin")) {
    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumThreads,
        rowId: entityId,
        data: {
          isPinned: parsed.data.action === "pin",
        },
      });
    } catch {
      // Ignore thread pin sync failures and keep moderation action record.
    }
  }

  await writeAuditLog({
    actorId: user.$id,
    actorName: user.name,
    action: "moderation.applied",
    entity: "moderation_action",
    entityId: createdModerationActionId,
    metadata: {
      moderationAction: parsed.data.action,
      targetUserId: parsed.data.targetUserId,
      scope: parsed.data.scope,
    },
  });

  revalidatePath("/moderator/reports");
  revalidatePath("/moderator");
  revalidatePath("/moderator/community");
  revalidatePath("/moderator/students");
  revalidatePath("/admin");
  revalidatePath("/admin/moderation");

  return actionSuccess();
}

export async function resolveModerationAction(formData: FormData): Promise<ActionResult> {
  const { user } = await requireRole(["admin", "moderator"]);

  const parsed = resolveModerationSchema.safeParse({
    actionId: String(formData.get("actionId") ?? ""),
  });

  if (!parsed.success) {
    return actionError("Invalid input: actionId is required");
  }

  const { tablesDB } = await createAdminClient();

  const existingAction = (await tablesDB
    .getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.moderationActions,
      rowId: parsed.data.actionId,
    })
    .catch(() => null)) as Record<string, unknown> | null;
  if (!existingAction) {
    return actionError("Moderation action not found.");
  }

  try {
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.moderationActions,
      rowId: parsed.data.actionId,
      data: {
        revertedBy: user.$id,
        revertedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to resolve moderation action."
    );
    return actionError("Failed to resolve moderation action.");
  }

  // Undo pin state (ADM-03): resolving a `pin` unpins the thread and
  // resolving an `unpin` re-pins it.
  const existingModerationAction = String(existingAction.action ?? "");
  const existingEntityType = String(existingAction.entityType ?? "");
  const existingEntityId = String(existingAction.entityId ?? "");
  if (
    (existingModerationAction === "pin" || existingModerationAction === "unpin") &&
    existingEntityType.toLowerCase().includes("thread") &&
    existingEntityId
  ) {
    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumThreads,
        rowId: existingEntityId,
        data: { isPinned: existingModerationAction === "unpin" },
      });
    } catch {
      // Keep the resolved moderation record even if pin sync fails.
    }
  }

  await writeAuditLog({
    actorId: user.$id,
    actorName: user.name,
    action: "moderation.resolved",
    entity: "moderation_action",
    entityId: parsed.data.actionId,
    metadata: { moderationAction: existingModerationAction },
  });

  revalidatePath("/moderator/reports");
  revalidatePath("/moderator");
  revalidatePath("/moderator/students");
  revalidatePath("/admin");
  revalidatePath("/admin/moderation");

  return actionSuccess();
}
