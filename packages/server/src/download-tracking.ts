"use server";

import { Query } from "node-appwrite";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { toNumber } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import {
  actionError,
  actionSuccess,
  type ActionResult,
} from "@amarbhaiya/server/lib/errors/action-result";

/**
 * Shared download counter for standalone resources (public notes on
 * apps/site and the student notes page on apps/app both call this).
 * Kept in sync with apps/app/src/server/actions/standalone-resources.ts
 * incrementResourceDownloadAction.
 */
export async function incrementResourceDownloadAction(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireAuth();

  const resourceId = String(formData.get("resourceId") ?? "");
  if (!resourceId) {
    return actionError("Resource ID is required.");
  }

  try {
    const { tablesDB } = await createAdminClient();
    const resource = await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
    });

    if (resource.isPublished === false) {
      return actionError("You do not have access to this resource.");
    }

    if (String(resource.accessModel ?? "free") === "paid") {
      // LMS-11: paid downloads require a completed resource purchase.
      const purchases = await tablesDB
        .listRows({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.resourcePurchases,
          queries: [
            Query.equal("userId", [user.$id]),
            Query.equal("resourceId", [resourceId]),
            Query.equal("status", ["completed"]),
            Query.limit(1),
          ],
        })
        .catch(() => null);
      if (!purchases || purchases.total === 0) {
        return actionError("You do not have access to this resource.");
      }
    }

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
      data: {
        downloadCount:
          Math.max(0, Math.round(toNumber(resource.downloadCount, 0))) + 1,
      },
    });

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to record download."
    );

    return actionError("Failed to record download.");
  }
}
