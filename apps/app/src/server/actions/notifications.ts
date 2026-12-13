"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";

import { requireAuth, requireRole } from "@amarbhaiya/server/appwrite/auth";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import { writeAuditLog } from "@amarbhaiya/server/audit";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { processInBatches } from "@/lib/utils/batch";
import { toNotificationActionUrl } from "@amarbhaiya/server/lib/utils/url";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

// ── Types ───────────────────────────────────────────────────────────────────

export type Notification = {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  link: string;
  isRead: boolean;
  createdAt: string;
};

type CreateNotificationInput = {
  userId: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  createdAt?: string;
};

type AdminTablesDB = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];
type AdminUsers = Awaited<ReturnType<typeof createAdminClient>>["users"];

function getNotificationBody(row: AnyRow): string {
  return String(row.message ?? row.body ?? "");
}

function getNotificationLink(row: AnyRow): string {
  return String(row.actionUrl ?? row.link ?? "");
}

async function writeNotificationEntry(
  tablesDB: AdminTablesDB,
  input: CreateNotificationInput
): Promise<void> {
  const userId = input.userId.trim();
  const title = input.title.trim();

  if (!userId || !title) {
    return;
  }

  const payload = {
    userId,
    type: input.type.trim() || "info",
    title,
    message: input.body?.trim() || "",
    actionUrl: toNotificationActionUrl(input.link?.trim() || ""),
    isRead: false,
    createdAt: input.createdAt || new Date().toISOString(),
  };

  try {
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.notifications,
      rowId: ID.unique(),
      data: payload,
    });
  } catch {
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.notifications,
      rowId: ID.unique(),
      data: {
        userId,
        type: input.type.trim() || "info",
        title,
        body: input.body?.trim() || "",
        link: toNotificationActionUrl(input.link?.trim() || ""),
        isRead: false,
        createdAt: input.createdAt || new Date().toISOString(),
      },
    });
  }
}

async function listAllAdminUserIds(users: AdminUsers): Promise<string[]> {
  const userIds: string[] = [];
  const pageSize = 100;
  let offset = 0;

  while (true) {
    const page = await users.list({
      queries: [
        Query.orderDesc("registration"),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
    });

    userIds.push(...page.users.map((user) => user.$id));

    if (page.users.length < pageSize) {
      break;
    }

    offset += page.users.length;
  }

  return userIds;
}

async function listUserIdsByRole(
  users: AdminUsers,
  role: "student" | "instructor" | "moderator" | "admin"
): Promise<string[]> {
  const userIds: string[] = [];
  const pageSize = 100;
  let offset = 0;

  while (true) {
    const page = await users.list({
      queries: [
        Query.orderDesc("registration"),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
    });

    for (const user of page.users) {
      if (getUserRole(user) === role) {
        userIds.push(user.$id);
      }
    }

    if (page.users.length < pageSize) {
      break;
    }

    offset += page.users.length;
  }

  return userIds;
}

export async function createNotificationEntry(
  input: CreateNotificationInput,
  tablesDB?: AdminTablesDB
): Promise<void> {
  if (tablesDB) {
    await writeNotificationEntry(tablesDB, input);
    return;
  }

  // No-client path is an admin-facing surface (ADM-01): any signed-in user
  // must not be able to push notifications to arbitrary recipients. Internal
  // system callers pass `tablesDB` above and skip this check.
  await requireRole(["admin"]);
  const adminClient = await createAdminClient();
  await writeNotificationEntry(adminClient.tablesDB, input);
}

// ── Get User Notifications ──────────────────────────────────────────────────

export async function getUserNotifications(): Promise<Notification[]> {
  const user = await requireAuth();

  try {
    const { tablesDB } = await createAdminClient();

    const rows = await listAllRows<AnyRow>(
      tablesDB,
      APPWRITE_CONFIG.tables.notifications,
      [Query.equal("userId", [user.$id]), Query.orderDesc("$createdAt")]
    );

    return rows.map((row) => {
      const r = row as AnyRow;
      return {
        id: r.$id,
        userId: String(r.userId ?? ""),
        type: String(r.type ?? "info"),
        title: String(r.title ?? ""),
        body: getNotificationBody(r),
        link: getNotificationLink(r),
        isRead: Boolean(r.isRead),
        createdAt: String(r.createdAt ?? r.$createdAt ?? ""),
      };
    });
  } catch {
    return [];
  }
}

// ── Get Unread Count ────────────────────────────────────────────────────────

export async function getUnreadNotificationCount(): Promise<number> {
  const user = await requireAuth();

  try {
    const { tablesDB } = await createAdminClient();

    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.notifications,
      queries: [
        Query.equal("userId", [user.$id]),
        Query.equal("isRead", [false]),
        Query.limit(1),
      ],
    });

    return result.total;
  } catch {
    return 0;
  }
}

// ── Mark as Read ────────────────────────────────────────────────────────────

export async function markNotificationReadAction(
  formData: FormData
): Promise<void> {
  const user = await requireAuth();

  const notificationId = String(formData.get("notificationId") ?? "");
  if (!notificationId) return;

  try {
    const { tablesDB } = await createAdminClient();
    const notification = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.notifications,
      rowId: notificationId,
    })) as AnyRow;

    if (String(notification.userId ?? "") !== user.$id) {
      return;
    }

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.notifications,
      rowId: notificationId,
      data: { isRead: true },
    });

    revalidatePath("/app/notifications");
    revalidatePath("/app/dashboard");
  } catch {
    // Non-critical
  }
}

// ── Mark All as Read ────────────────────────────────────────────────────────

export async function markAllNotificationsReadAction(): Promise<void> {
  const user = await requireAuth();
  const { tablesDB } = await createAdminClient();

  try {
    while (true) {
      const result = await tablesDB.listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.notifications,
        queries: [
          Query.equal("userId", [user.$id]),
          Query.equal("isRead", [false]),
          Query.limit(200),
        ],
      });

      const unreadRows = result.rows as AnyRow[];
      if (unreadRows.length === 0) {
        break;
      }

      await processInBatches(unreadRows, 25, async (row) => {
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.notifications,
          rowId: row.$id,
          data: { isRead: true },
        });
      });

      if (unreadRows.length < 200) {
        break;
      }
    }

    revalidatePath("/app/notifications");
    revalidatePath("/app/dashboard");
  } catch {
    // Non-critical
  }
}

// ── Send Notification (admin/system utility) ────────────────────────────────

export async function sendNotificationAction(
  formData: FormData
): Promise<ActionResult> {
  await requireRole(["admin"]);

  const userId = String(formData.get("userId") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const type = String(formData.get("type") ?? "info");

  if (!userId || !title) return actionError("User ID and title are required.");

  try {
    const { tablesDB } = await createAdminClient();

    await createNotificationEntry(
      {
        userId,
        type,
        title,
        body,
        link,
      },
      tablesDB
    );

    revalidatePath("/admin/notifications");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to send notification.");
  }
}

// ── Broadcast Notification (to all users) ───────────────────────────────────

export async function broadcastNotificationAction(
  formData: FormData
): Promise<ActionResult> {
  await requireRole(["admin"]);

  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const type = String(formData.get("type") ?? "announcement");

  if (!title) return actionError("Title is required.");

  try {
    const { tablesDB, users } = await createAdminClient();

    const allUserIds = await listAllAdminUserIds(users);
    const createdAt = new Date().toISOString();

    await processInBatches(allUserIds, 50, async (userId) => {
      await createNotificationEntry(
        {
          userId,
          type,
          title,
          body,
          link,
          createdAt,
        },
        tablesDB
      );
    });

    revalidatePath("/admin/notifications");
    revalidatePath("/admin");
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to broadcast.");
  }
}

// ── Send Notification to Role (ADM-12) ──────────────────────────────────────

const NOTIFICATION_ROLES = ["student", "instructor", "moderator", "admin"] as const;
type NotificationRole = (typeof NOTIFICATION_ROLES)[number];

export async function sendNotificationToRoleAction(
  formData: FormData
): Promise<ActionResult<string>> {
  const { user } = await requireRole(["admin"]);

  const roleRaw = String(formData.get("role") ?? "").trim().toLowerCase();
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const type = String(formData.get("type") ?? "announcement").trim() || "announcement";

  if (!(NOTIFICATION_ROLES as readonly string[]).includes(roleRaw)) {
    return actionError("A valid role is required.");
  }
  const role = roleRaw as NotificationRole;

  if (!title) return actionError("Title is required.");

  try {
    const { tablesDB, users } = await createAdminClient();

    const recipientIds = await listUserIdsByRole(users, role);
    const createdAt = new Date().toISOString();

    await processInBatches(recipientIds, 50, async (userId) => {
      await createNotificationEntry(
        {
          userId,
          type,
          title,
          body,
          link,
          createdAt,
        },
        tablesDB
      );
    });

    await writeAuditLog({
      actorId: user.$id,
      actorName: user.name,
      action: "notification.role_sent",
      entity: "notification",
      entityId: role,
      metadata: { role, recipientCount: recipientIds.length, title, type },
    });

    revalidatePath("/admin/notifications");
    revalidatePath("/admin");
    return actionSuccess(
      `Notification sent to ${recipientIds.length} ${role}${recipientIds.length === 1 ? "" : "s"}.`
    );
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to send notification to role.");
  }
}
