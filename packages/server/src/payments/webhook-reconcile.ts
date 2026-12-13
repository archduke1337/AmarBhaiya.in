import { Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import type { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { reconcileCoursePayment } from "@amarbhaiya/server/payments/course-payment";
import { recordCouponUsageForPayment } from "@amarbhaiya/server/payments/coupon-usage";
import { getRazorpayClient } from "@amarbhaiya/server/payments/razorpay";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

type TablesDbClient = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];

type FailedPaymentRow = AnyRow & {
  userId?: string;
  courseId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  providerRef?: string;
  providerPaymentId?: string;
  couponCode?: string;
};

/**
 * PAY-03 reconciliation sweep: find locally "failed" payments that the
 * provider actually captured (e.g. a captured webhook was lost or arrived
 * after a failed transition) and recover them via reconcileCoursePayment
 * with allowTerminalRecovery. A row is only recovered when the provider
 * payment is "captured" and its amount/currency exactly match the local
 * row — the same proof the verify route requires. "refunded" rows are
 * never touched (the scan only reads status "failed").
 *
 * Bounded: at most 50 rows page x 5 pages (250 rows) per call. Candidates
 * are snapshotted first so rows leaving the "failed" set during the sweep
 * cannot shift offsets and skip neighbours.
 *
 * Returns the number of payments reconciled to "completed".
 */
export async function reconcileCapturedAfterTerminal(
  tablesDB: TablesDbClient
): Promise<number> {
  const pageSize = 50;
  const maxPages = 5;

  const candidates: FailedPaymentRow[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.payments,
      queries: [
        Query.equal("status", ["failed"]),
        Query.orderDesc("$createdAt"),
        Query.limit(pageSize),
        Query.offset(page * pageSize),
      ],
    });
    const rows = result.rows as FailedPaymentRow[];
    candidates.push(...rows);
    if (rows.length < pageSize) {
      break;
    }
  }

  let reconciledCount = 0;

  for (const row of candidates) {
    const providerPaymentId = String(row.providerPaymentId ?? "").trim();
    if (!providerPaymentId) {
      continue;
    }

    try {
      const providerPayment = (await getRazorpayClient().payments.fetch(
        providerPaymentId
      )) as unknown as {
        status?: unknown;
        amount?: unknown;
        currency?: unknown;
        order_id?: unknown;
      };

      const providerStatus = String(providerPayment.status ?? "");
      if (providerStatus !== "captured") {
        continue;
      }

      const providerAmountRaw = Number(providerPayment.amount);
      const providerAmount = Number.isFinite(providerAmountRaw)
        ? Math.round(providerAmountRaw)
        : null;
      const localAmountRaw = Number(row.amount);
      const expectedAmount = Number.isFinite(localAmountRaw)
        ? Math.round(localAmountRaw)
        : null;
      const providerCurrency = String(providerPayment.currency ?? "").toUpperCase();
      const localCurrency = String(row.currency ?? "").toUpperCase() || "INR";

      if (
        providerAmount === null ||
        expectedAmount === null ||
        providerAmount !== expectedAmount ||
        (providerCurrency.length > 0 && providerCurrency !== localCurrency)
      ) {
        console.warn("[webhook-reconcile] provider amount/currency mismatch — skipping", {
          paymentId: row.$id,
          providerPaymentId,
          providerAmount,
          expectedAmount,
          providerCurrency: providerCurrency || null,
          localCurrency,
        });
        continue;
      }

      const providerRef =
        String(row.providerRef ?? "").trim() ||
        String(providerPayment.order_id ?? "").trim() ||
        providerPaymentId;

      const result = await reconcileCoursePayment({
        tablesDB,
        providerRef,
        providerPaymentId,
        status: "completed",
        userId: typeof row.userId === "string" && row.userId.length > 0 ? row.userId : null,
        courseId:
          typeof row.courseId === "string" && row.courseId.length > 0 ? row.courseId : null,
        amount: expectedAmount,
        currency: localCurrency,
        providerAmount,
        providerCurrency: providerCurrency || localCurrency,
        providerStatus,
        allowTerminalRecovery: true,
      });

      if (result.paymentFound && result.finalStatus === "completed") {
        reconciledCount += 1;

        const couponCode = typeof row.couponCode === "string" ? row.couponCode : "";
        if (result.paymentId && couponCode) {
          await recordCouponUsageForPayment(tablesDB, {
            paymentId: result.paymentId,
            couponCode,
          }).catch((error) => {
            console.error("[webhook-reconcile] coupon usage recording failed", {
              paymentId: result.paymentId,
              providerPaymentId,
              reason: error instanceof Error ? error.message : "unknown error",
            });
          });
        }
      }
    } catch (error) {
      console.error("[webhook-reconcile] failed to reconcile payment", {
        paymentId: row.$id,
        providerPaymentId,
        reason: error instanceof Error ? error.message : "unknown error",
      });
    }
  }

  return reconciledCount;
}
