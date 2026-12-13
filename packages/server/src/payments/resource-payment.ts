import { ID, Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import type { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { canTransitionPaymentStatus } from "@amarbhaiya/server/payments/course-payment";
import {
  createRazorpayOrder,
  getRazorpayPublicKey,
} from "@amarbhaiya/server/payments/razorpay";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

type TablesDbClient = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];

export type ResourcePurchaseStatus = "pending" | "completed" | "failed" | "refunded";
export const RESOURCE_ORDER_KIND = "standalone_resource";
const RESOURCE_CURRENCY = "INR";

type ResourcePurchaseRow = AnyRow & {
  userId?: string;
  resourceId?: string;
  paymentId?: string | null;
  amount?: number;
  status?: string;
  providerRef?: string | null;
};

export class ResourcePaymentError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function normalizeStatus(value: unknown): ResourcePurchaseStatus | null {
  return value === "pending" ||
    value === "completed" ||
    value === "failed" ||
    value === "refunded"
    ? value
    : null;
}

function toNumberOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function listPurchasesForUserResource(
  tablesDB: TablesDbClient,
  userId: string,
  resourceId: string
): Promise<ResourcePurchaseRow[]> {
  const result = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.resourcePurchases,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("resourceId", [resourceId]),
      Query.orderDesc("$createdAt"),
      Query.limit(10),
    ],
  });
  return result.rows as ResourcePurchaseRow[];
}

export async function hasCompletedResourcePurchase(
  tablesDB: TablesDbClient,
  userId: string,
  resourceId: string
): Promise<boolean> {
  const result = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.resourcePurchases,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("resourceId", [resourceId]),
      Query.equal("status", ["completed"]),
      Query.limit(1),
    ],
  });
  return result.total > 0;
}

export async function getCompletedResourcePurchaseIds(
  tablesDB: TablesDbClient,
  userId: string
): Promise<Set<string>> {
  const result = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.resourcePurchases,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("status", ["completed"]),
      Query.limit(1000),
    ],
  });
  return new Set(
    (result.rows as ResourcePurchaseRow[])
      .map((row) => (typeof row.resourceId === "string" ? row.resourceId : ""))
      .filter(Boolean)
  );
}

export async function findResourcePurchaseByProviderRef(
  tablesDB: TablesDbClient,
  providerRef: string,
  providerPaymentId?: string | null
): Promise<ResourcePurchaseRow | null> {
  try {
    const queries = providerPaymentId
      ? [Query.equal("paymentId", [providerPaymentId]), Query.limit(1)]
      : [Query.equal("providerRef", [providerRef]), Query.orderDesc("$createdAt"), Query.limit(1)];
    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.resourcePurchases,
      queries,
    });
    if (result.rows.length > 0 || !providerPaymentId) {
      return (result.rows[0] as ResourcePurchaseRow | undefined) ?? null;
    }
    const legacy = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.resourcePurchases,
      queries: [
        Query.equal("providerRef", [providerRef]),
        Query.orderDesc("$createdAt"),
        Query.limit(1),
      ],
    });
    return (legacy.rows[0] as ResourcePurchaseRow | undefined) ?? null;
  } catch {
    // Table may not exist until setup-appwrite.mjs has been run (LMS-11);
    // callers treat "not found" as the cue to fall through to course logic.
    return null;
  }
}

/**
 * Create a Razorpay order for a paid standalone resource (LMS-11).
 *
 * v1 intentionally has NO coupon support: coupon redemption is recorded
 * against `payments` rows (recordCouponUsageForPayment commits the coupon
 * counter + payments.couponUsageRecorded marker atomically), and resource
 * purchases deliberately do not create `payments` rows (`payments.courseId`
 * is required). Callers must reject `couponCode` with a 400 instead of
 * silently dropping a discount. Server-side price is authoritative.
 *
 * The (userId, resourceId) unique index means there is at most one
 * purchase row per user/resource: a completed row blocks re-buy (409),
 * while pending/failed/refunded rows are reused with a fresh order.
 */
export async function createResourceOrder({
  tablesDB,
  userId,
  resourceId,
  currency = RESOURCE_CURRENCY,
}: {
  tablesDB: TablesDbClient;
  userId: string;
  resourceId: string;
  currency?: string;
}): Promise<{
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  purchaseId: string;
}> {
  const resource = (await tablesDB
    .getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
    })
    .catch(() => null)) as AnyRow | null;

  if (!resource || resource.isPublished === false) {
    throw new ResourcePaymentError("Resource not found", 404);
  }

  const price = Number(resource.price ?? 0);
  if (String(resource.accessModel ?? "free") !== "paid" || !(price > 0)) {
    throw new ResourcePaymentError("This resource does not require payment", 400);
  }

  const existing = await listPurchasesForUserResource(tablesDB, userId, resourceId);
  if (existing.some((row) => row.status === "completed")) {
    throw new ResourcePaymentError("You already own this resource.", 409);
  }

  const amountInPaise = Math.round(price * 100);
  let purchaseRow = existing.find((row) => row.status !== "completed") ?? null;

  if (!purchaseRow) {
    const newId = ID.unique();
    try {
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.resourcePurchases,
        rowId: newId,
        data: {
          userId,
          resourceId,
          paymentId: null,
          amount: amountInPaise,
          status: "pending",
          providerRef: null,
          createdAt: new Date().toISOString(),
        },
      });
      purchaseRow = { $id: newId } as ResourcePurchaseRow;
    } catch {
      // Unique-index race (concurrent order creation): reuse the winner row.
      const raced = await listPurchasesForUserResource(tablesDB, userId, resourceId);
      if (raced.some((row) => row.status === "completed")) {
        throw new ResourcePaymentError("You already own this resource.", 409);
      }
      purchaseRow = raced.find((row) => row.status !== "completed") ?? null;
      if (!purchaseRow) {
        throw new ResourcePaymentError("Failed to create purchase session.", 500);
      }
    }
  }

  const receipt = `res_${Date.now()}_${userId.slice(0, 8)}`;
  const order = await createRazorpayOrder({
    amount: amountInPaise,
    currency,
    receipt,
    notes: {
      userId,
      resourceId,
      kind: RESOURCE_ORDER_KIND,
    },
  });

  await tablesDB.updateRow({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.resourcePurchases,
    rowId: purchaseRow.$id,
    data: {
      amount: amountInPaise,
      status: "pending",
      providerRef: order.id,
      paymentId: null,
    },
  });

  return {
    keyId: getRazorpayPublicKey(),
    orderId: order.id,
    amount: amountInPaise,
    currency: order.currency,
    purchaseId: purchaseRow.$id,
  };
}

/**
 * Reconcile a resource purchase from a verified payment (client verify or
 * webhook). Mirrors reconcileCoursePayment semantics without enrollments:
 * a completed row IS the entitlement checked by the download route.
 */
export async function reconcileResourcePurchase({
  tablesDB,
  providerRef,
  providerPaymentId,
  status,
  userId,
  resourceId,
  amount,
  providerAmount,
  providerCurrency,
  providerStatus,
  allowTerminalRecovery,
}: {
  tablesDB: TablesDbClient;
  providerRef: string;
  providerPaymentId?: string | null;
  status: ResourcePurchaseStatus;
  userId?: string | null;
  resourceId?: string | null;
  amount?: number | null;
  providerAmount?: number | null;
  providerCurrency?: string | null;
  providerStatus?: string | null;
  allowTerminalRecovery?: boolean;
}): Promise<{
  purchaseId: string | null;
  resourceId: string | null;
  userId: string | null;
  finalStatus: ResourcePurchaseStatus | null;
  paymentFound: boolean;
  amountMismatch: boolean;
  transitionIgnored: boolean;
}> {
  let existing = await findResourcePurchaseByProviderRef(
    tablesDB,
    providerRef,
    providerPaymentId
  );

  // Stale-order delivery: re-ordering reuses the single (userId, resourceId)
  // row with a fresh providerRef, so a late webhook/verify for the previous
  // order misses the providerRef lookup. Adopt that row (callers have
  // already proven signature/capture or signed-webhook authenticity) and
  // re-point providerRef on update below.
  if (!existing && userId && resourceId) {
    const rows = await listPurchasesForUserResource(tablesDB, userId, resourceId).catch(
      () => [] as ResourcePurchaseRow[]
    );
    existing = rows[0] ?? null;
  }

  const resolvedUserId =
    typeof existing?.userId === "string" && existing.userId.length > 0
      ? existing.userId
      : userId ?? null;
  const resolvedResourceId =
    typeof existing?.resourceId === "string" && existing.resourceId.length > 0
      ? existing.resourceId
      : resourceId ?? null;
  const localAmount = toNumberOrNull(existing?.amount);
  const providerAmountValue =
    providerAmount === null || providerAmount === undefined
      ? null
      : toNumberOrNull(providerAmount);
  const resolvedAmount =
    localAmount ?? providerAmountValue ?? toNumberOrNull(amount) ?? null;
  const providerCurrencyValue =
    typeof providerCurrency === "string" && providerCurrency.length > 0
      ? providerCurrency.toUpperCase()
      : null;

  const amountMismatch =
    status === "completed" &&
    localAmount !== null &&
    providerAmountValue !== null &&
    (Math.round(localAmount) !== Math.round(providerAmountValue) ||
      (providerCurrencyValue !== null && providerCurrencyValue !== RESOURCE_CURRENCY));
  if (amountMismatch) {
    console.error("[ResourcePayments] amount mismatch — completion blocked", {
      providerRef,
      providerPaymentId: providerPaymentId ?? null,
      purchaseId: existing?.$id ?? null,
      localAmount,
      providerAmount: providerAmountValue,
      providerCurrency: providerCurrencyValue,
    });
  }

  const currentStatus = normalizeStatus(existing?.status);
  const terminalRecovery =
    allowTerminalRecovery === true &&
    !amountMismatch &&
    (providerStatus === undefined || providerStatus === null || providerStatus === "captured") &&
    currentStatus === "failed" &&
    status === "completed";

  let transitionAccepted = existing
    ? !amountMismatch && canTransitionPaymentStatus(currentStatus, status, terminalRecovery)
    : false;
  let finalStatus: ResourcePurchaseStatus | null = existing
    ? transitionAccepted
      ? status
      : currentStatus
    : null;
  let purchaseId: string | null = existing?.$id ?? null;
  let paymentFound = Boolean(existing);

  if (!existing) {
    if (
      status === "completed" &&
      resolvedUserId &&
      resolvedResourceId &&
      resolvedAmount !== null &&
      !amountMismatch
    ) {
      try {
        const newId = ID.unique();
        await tablesDB.createRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.resourcePurchases,
          rowId: newId,
          data: {
            userId: resolvedUserId,
            resourceId: resolvedResourceId,
            paymentId: providerPaymentId ?? null,
            amount: resolvedAmount,
            status: "completed",
            providerRef,
            createdAt: new Date().toISOString(),
          },
        });
        purchaseId = newId;
        paymentFound = true;
        finalStatus = "completed";
        transitionAccepted = true;
      } catch {
        // Unique (userId, resourceId) conflict: an entitlement may already
        // exist from a parallel verify/webhook delivery. Re-read it.
        const raced = resolvedUserId
          ? await listPurchasesForUserResource(tablesDB, resolvedUserId, resolvedResourceId).catch(
              () => [] as ResourcePurchaseRow[]
            )
          : [];
        const completed = raced.find((row) => row.status === "completed");
        if (completed) {
          purchaseId = completed.$id;
          paymentFound = true;
          finalStatus = "completed";
          transitionAccepted = true;
        }
      }
    }
    if (!paymentFound) {
      console.warn(
        `[ResourcePayments] No local purchase row for providerRef ${providerRef}; ignoring reconciliation.`
      );
    }
  } else if (!transitionAccepted) {
    if (!amountMismatch) {
      console.warn(
        `[ResourcePayments] Ignoring disallowed transition ${currentStatus ?? "unknown"} -> ${status} for providerRef ${providerRef}.`
      );
    }
  } else {
    const data: Record<string, unknown> = {};
    if (status !== currentStatus) data.status = status;
    if (
      typeof providerPaymentId === "string" &&
      providerPaymentId.length > 0 &&
      String(existing.paymentId ?? "") !== providerPaymentId
    ) {
      data.paymentId = providerPaymentId;
    }
    if (resolvedAmount !== null) data.amount = resolvedAmount;
    if (!existing.userId && resolvedUserId) data.userId = resolvedUserId;
    if (!existing.resourceId && resolvedResourceId) data.resourceId = resolvedResourceId;
    if (providerRef && String(existing.providerRef ?? "") !== providerRef) {
      data.providerRef = providerRef;
    }
    if (Object.keys(data).length > 0) {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.resourcePurchases,
        rowId: existing.$id,
        data,
      });
    }
  }

  return {
    purchaseId,
    resourceId: resolvedResourceId,
    userId: resolvedUserId,
    finalStatus,
    paymentFound,
    amountMismatch,
    transitionIgnored: Boolean(
      existing && !amountMismatch && !transitionAccepted && finalStatus !== status
    ),
  };
}
