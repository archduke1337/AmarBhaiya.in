import "server-only";

import { ID } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";

// ── Audit Log Writer (ADM-04) ────────────────────────────────────────────────
// Best-effort: writes go to the `audit_logs` table via the admin client and
// never throw — a failed audit write must not break the underlying action.
// Callers log first-class actions (role changes, moderation, coupons,
// subscriptions, marketing/category edits, visibility changes) here so the
// admin audit trail reflects recorded events instead of claiming coverage
// it does not have.

export type AuditLogInput = {
  actorId: string;
  actorName?: string;
  action: string;
  entity: string;
  entityId: string;
  metadata?: Record<string, unknown> | string;
};

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    if (!input.actorId || !input.action || !input.entity || !input.entityId) {
      return;
    }

    const metadata =
      typeof input.metadata === "string"
        ? input.metadata
        : input.metadata
          ? JSON.stringify(input.metadata)
          : "";

    const { tablesDB } = await createAdminClient();
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.auditLogs,
      rowId: ID.unique(),
      data: {
        actorId: input.actorId,
        actorName: input.actorName || input.actorId,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        metadata,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error(
      "[Audit] Failed to write audit log:",
      error instanceof Error ? error.message : error
    );
  }
}
