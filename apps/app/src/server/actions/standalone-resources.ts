"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAuth, requireRole } from "@amarbhaiya/server/appwrite/auth";
import { userCanManageResource } from "@amarbhaiya/server/appwrite/access";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { executeDeletePlan } from "@amarbhaiya/server/appwrite/delete-plan";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { parseFiniteNumber } from "@/lib/utils/number";
import { toNumber } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";

// ── Schema ──────────────────────────────────────────────────────────────────

const createResourceSchema = z.object({
  title: z.string().trim().min(4, "Title must be at least 4 characters.").max(300),
  description: z.string().trim().optional(),
  type: z.enum(["notes", "worksheet", "test_paper", "video", "other"]),
  accessModel: z.enum(["free", "paid"]).default("free"),
  price: z.number().min(0).default(0),
  isPublished: z.boolean().default(false),
});

// ── Types ───────────────────────────────────────────────────────────────────

export type StandaloneResource = {
  id: string;
  instructorId: string;
  instructorName: string;
  title: string;
  description: string;
  type: string;
  accessModel: string;
  price: number;
  fileId: string;
  thumbnailId: string;
  downloadCount: number;
  isPublished: boolean;
  tags: string[];
  createdAt: string;
};

// ── Create ──────────────────────────────────────────────────────────────────

export async function createStandaloneResourceAction(
  formData: FormData
): Promise<ActionResult> {
  const { user } = await requireRole(["admin", "instructor"]);

  const parsed = createResourceSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? "").trim() || undefined,
    type: String(formData.get("type") ?? "notes"),
    accessModel: String(formData.get("accessModel") ?? "free"),
    price: Number(formData.get("price") ?? 0),
    isPublished: formData.get("isPublished") === "on",
  });

  if (!parsed.success) {
    return actionError("Invalid resource data.");
  }
  // LMS-11: paid standalone resources now have a purchase/entitlement
  // flow (server/payments/resource-payment.ts). Paid requires a price.
  if (parsed.data.accessModel === "paid" && !(parsed.data.price > 0)) {
    return actionError("Paid resources must have a price greater than 0.");
  }
  try {
    const { tablesDB } = await createAdminClient();

    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: ID.unique(),
      data: {
        instructorId: user.$id,
        instructorName: user.name,
        title: parsed.data.title,
        description: parsed.data.description || "",
        type: parsed.data.type,
        accessModel: parsed.data.accessModel,
        price: parsed.data.accessModel === "paid" ? parsed.data.price : 0,
        fileId: "",
        thumbnailId: "",
        downloadCount: 0,
        isPublished: parsed.data.isPublished,
        tags: [],
        createdAt: new Date().toISOString(),
      },
    });

    revalidatePath("/instructor/resources");
    revalidatePath("/admin/courses");

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to create resource."
    );

    return actionError("Failed to create resource.");
  }
}

// ── Update ──────────────────────────────────────────────────────────────────

export async function updateStandaloneResourceAction(
  formData: FormData
): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const resourceId = String(formData.get("resourceId") ?? "");
  if (!resourceId) {
    return actionError("Resource ID is required.");
  }
  if (!(await userCanManageResource(resourceId, role, user.$id))) {
    return actionError("You do not have permission to manage this resource.");
  }

  const data: Record<string, unknown> = {};

  const title = String(formData.get("title") ?? "").trim();
  if (title) data.title = title;

  const description = String(formData.get("description") ?? "").trim();
  if (formData.has("description")) data.description = description;

  const type = String(formData.get("type") ?? "");
  if (["notes", "worksheet", "test_paper", "video", "other"].includes(type)) {
    data.type = type;
  }

  const accessModel = String(formData.get("accessModel") ?? "");
  // LMS-11: paid standalone resources have a purchase/entitlement flow
  // (server/payments/resource-payment.ts); paid requires price > 0.
  if (["free", "paid"].includes(accessModel)) {
    data.accessModel = accessModel;
    if (accessModel === "paid") {
      const price = parseFiniteNumber(formData.get("price"));
      if (price === null || price <= 0) {
        return actionError("Paid resources must have a price greater than 0.");
      }
      data.price = price;
    } else {
      data.price = 0;
    }
  }

  data.isPublished = formData.get("isPublished") === "on";

  try {
    const { tablesDB } = await createAdminClient();

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
      data,
    });

    revalidatePath("/instructor/resources");

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to update resource."
    );

    return actionError("Failed to update resource.");
  }
}

// ── Download tracking ───────────────────────────────────────────────────────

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

    const current = resource;

    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
      data: {
        downloadCount: Math.max(0, Math.round(toNumber(current.downloadCount, 0))) + 1,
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

// ── Delete ──────────────────────────────────────────────────────────────────
export async function deleteStandaloneResourceAction(
  formData: FormData
): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const resourceId = String(formData.get("resourceId") ?? "");
  if (!resourceId) {
    return actionError("Resource ID is required.");
  }
  try {
    const { tablesDB, storage } = await createAdminClient();
    const resource = await userCanManageResource(resourceId, role, user.$id);
    if (!resource) {
      return actionError("You do not have permission to manage this resource.");
    }
    const deleted = await executeDeletePlan({
      tablesDB,
      storage,
      plan: {
        stagedDeletes: [
          {
            tableId: APPWRITE_CONFIG.tables.standaloneResources,
            rowId: resourceId,
          },
        ],
        fileDeletes: [
          {
            bucketId: APPWRITE_CONFIG.buckets.resourceFiles,
            fileIds: [String(resource.fileId ?? "")],
          },
        ],
      },
      label: `standalone resource ${resourceId}`,
    });
    if (!deleted) {
      return actionError("Failed to delete resource.");
    }
    revalidatePath("/instructor/resources");

    return actionSuccess();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Failed to delete resource."
    );

    return actionError("Failed to delete resource.");
  }
}

// ── List (for instructor dashboard) ─────────────────────────────────────────

export async function getInstructorResources(): Promise<StandaloneResource[]> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  try {
    const queries =
      role === "admin"
        ? [Query.orderDesc("$createdAt")]
        : [
            Query.equal("instructorId", [user.$id]),
            Query.orderDesc("$createdAt"),
          ];

    const { tablesDB } = await createAdminClient();
    const rows = await listAllRows(
      tablesDB,
      APPWRITE_CONFIG.tables.standaloneResources,
      queries
    );

    return rows.map((row) => {
      const r = row;
      return {
        id: r.$id,
        instructorId: String(r.instructorId ?? ""),
        instructorName: String(r.instructorName ?? ""),
        title: String(r.title ?? ""),
        description: String(r.description ?? ""),
        type: String(r.type ?? "notes"),
        accessModel: String(r.accessModel ?? "free"),
        price: Number(r.price ?? 0),
        fileId: String(r.fileId ?? ""),
        thumbnailId: String(r.thumbnailId ?? ""),
        downloadCount: Number(r.downloadCount ?? 0),
        isPublished: Boolean(r.isPublished),
        tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
        createdAt: String(r.createdAt ?? ""),
      };
    });
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Failed to load instructor resources."
    );

    return [];
  }
}
