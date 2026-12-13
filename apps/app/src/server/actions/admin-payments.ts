"use server";

import { revalidatePath } from "next/cache";

import { ID, Query } from "node-appwrite";
import { requireRole } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { getRazorpayClient } from "@amarbhaiya/server/payments/razorpay";
import { createNotificationEntry } from "@/server/actions/notifications";
import { reconcileCoursePayment } from "@amarbhaiya/server/payments/course-payment";
import { reconcileCapturedAfterTerminal } from "@amarbhaiya/server/payments/webhook-reconcile";
import { writeAuditLog } from "@amarbhaiya/server/audit";

/**
 * Update a payment's status manually from the admin panel.
 * Valid transitions: pending→completed, pending→failed, completed→refunded
 */
export async function updatePaymentStatusAction(formData: FormData): Promise<ActionResult> {
  await requireRole(["admin"]);

  const paymentId = String(formData.get("paymentId") ?? "").trim();
  const newStatus = String(formData.get("status") ?? "").trim();

  if (!paymentId || !newStatus) {
    return actionError("Payment ID and status are required.");
  }

  const validStatuses = ["pending", "completed", "failed", "refunded"];
  if (!validStatuses.includes(newStatus)) {
    return actionError("Invalid status. Must be: pending, completed, failed, or refunded.");
  }

  const { tablesDB } = await createAdminClient();

  try {
    const existing = await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.payments,
      rowId: paymentId,
    }).catch(() => null) as Record<string, unknown> | null;

    if (!existing) {
      return actionError("Payment record not found.");
    }

    const currentStatus = String(existing.status ?? "");

    // PAY-05: provider-backed payments must be refunded through the Razorpay
    // refund action so money actually moves. The local completed->refunded
    // path below remains only for manual/internal rows (no providerPaymentId).
    if (newStatus === "refunded" && String(existing.providerPaymentId ?? "").trim()) {
      return actionError(
        "This payment has a Razorpay payment ID. Use Process Refund to refund it at the provider instead of changing its status manually."
      );
    }

    // Validate transitions — mirrors the canonical state machine in
    // server/payments/course-payment.ts (canTransitionPaymentStatus)
    const validTransitions: Record<string, string[]> = {
      pending: ["completed", "failed"],
      completed: ["refunded"],
      failed: [],
      refunded: [],
    };

    const allowed = validTransitions[currentStatus] ?? [];
    if (!allowed.includes(newStatus)) {
      return actionError(`Cannot transition from "${currentStatus}" to "${newStatus}". Allowed: ${allowed.join(", ") || "none"}.`);
    }

    const reconciliation = await reconcileCoursePayment({
      tablesDB,
      providerRef: String(existing.providerRef ?? paymentId),
      providerPaymentId: String(existing.providerPaymentId ?? "") || null,
      status: newStatus as "pending" | "completed" | "failed" | "refunded",
      userId: String(existing.userId ?? "") || null,
      courseId: String(existing.courseId ?? "") || null,
      amount: Number(existing.amount ?? 0),
      currency: String(existing.currency ?? "INR"),
    });

    if (!reconciliation.paymentFound) {
      return actionError("Payment record could not be reconciled.");
    }

    // If refunding a completed payment, also deactivate the enrollment
    if (newStatus === "refunded" && currentStatus === "completed") {
      const courseId = String(existing.courseId ?? "");
      const userId = String(existing.userId ?? "");
      if (courseId && userId) {
        try {
          const enrollments = await tablesDB.listRows({
            databaseId: APPWRITE_CONFIG.databaseId,
            tableId: APPWRITE_CONFIG.tables.enrollments,
            queries: [
              Query.equal("courseId", [courseId]),
              Query.equal("userId", [userId]),
              Query.equal("isActive", [true]),
            ],
          });

          for (const enrollment of enrollments.rows) {
            await tablesDB.updateRow({
              databaseId: APPWRITE_CONFIG.databaseId,
              tableId: APPWRITE_CONFIG.tables.enrollments,
              rowId: enrollment.$id,
              data: {
                isActive: false,
                status: "cancelled",
              },
            });
          }
        } catch {
          // Non-critical - enrollment deactivation is best-effort
        }
      }
    }

    // ── Write audit log ────────────────────────────────────────────────────
    try {
      const { user } = await requireRole(["admin"]);
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.auditLogs,
        rowId: ID.unique(),
        data: {
          actorId: user.$id,
          actorName: user.name || "Admin",
          action: `payment.${newStatus}`,
          entity: "payment",
          entityId: paymentId,
          metadata: JSON.stringify({
            previousStatus: currentStatus,
            newStatus,
            amount: existing.amount,
            courseId: existing.courseId,
            userId: existing.userId,
          }),
          createdAt: new Date().toISOString(),
        },
      });
    } catch {
      // Non-critical — audit log failure shouldn't block the operation
    }

    // Revalidate payment-related paths
    revalidatePath("/admin/payments");
    revalidatePath("/admin");

    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to update payment status.");
  }
}

/**
 * Process a refund via Razorpay API and update the payment status.
 * Requires the payment to have a valid providerRef (Razorpay payment ID).
 */
export async function processRefundAction(formData: FormData): Promise<ActionResult<string>> {
  const { user: caller } = await requireRole(["admin"]);

  const paymentId = String(formData.get("paymentId") ?? "").trim();
  const amountStr = String(formData.get("amount") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();

  if (!paymentId) {
    return actionError("Payment ID is required.");
  }

  const { tablesDB } = await createAdminClient();

  try {
    const existing = await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.payments,
      rowId: paymentId,
    }).catch(() => null) as Record<string, unknown> | null;

    if (!existing) {
      return actionError("Payment record not found.");
    }

    const currentStatus = String(existing.status ?? "");
    if (currentStatus !== "completed") {
      return actionError(`Cannot refund a payment with status "${currentStatus}". Only completed payments can be refunded.`);
    }

    const providerPaymentId = String(existing.providerPaymentId ?? "");
    if (!providerPaymentId) {
      return actionError("No Razorpay payment ID found. This payment must be reconciled before it can be refunded.");
    }

    const courseId = String(existing.courseId ?? "");
    const userId = String(existing.userId ?? "");

    const originalAmount = Number(existing.amount ?? 0);
    // PAY-05: integer-paise comparison (round the rupee->paise conversion so
    // float artefacts like 499.0000001*100 don't spuriously fail the gate).
    // An optional amount is a partial refund: it must be > 0 and, together
    // with any previous partial refunds, must not exceed the original
    // amount. Omitting the amount refunds whatever remains refundable.
    const originalPaise = Math.round(originalAmount);
    const previousRefundRaw = Number(existing.refundAmount ?? 0);
    const previousRefundPaise =
      Number.isFinite(previousRefundRaw) && previousRefundRaw > 0
        ? Math.round(previousRefundRaw)
        : 0;
    const isExplicitAmount = amountStr.length > 0;
    const requestedAmount = isExplicitAmount
      ? Math.round(Number(amountStr) * 100)
      : originalPaise - previousRefundPaise;
    if (
      !Number.isFinite(originalPaise) ||
      originalPaise <= 0 ||
      !Number.isFinite(requestedAmount) ||
      requestedAmount <= 0
    ) {
      return actionError("Refund amount must be greater than zero.");
    }
    if (
      requestedAmount > originalPaise ||
      previousRefundPaise + requestedAmount > originalPaise
    ) {
      return actionError(
        "Refund amount exceeds the original payment amount (including any previous partial refunds)."
      );
    }
    const cumulativeRefundPaise = previousRefundPaise + requestedAmount;
    const isPartialRefund = cumulativeRefundPaise < originalPaise;

    // Process refund via Razorpay
    let refundResult: Record<string, unknown> | null = null;
    try {
      const razorpay = getRazorpayClient();
      const refundOptions: Record<string, unknown> = {
        notes: {
          reason: reason || "Admin-initiated refund",
          adminRefund: "true",
        },
      };

      // Omitting amount requests a full refund from Razorpay (single-shot
      // full refund only). Partial refunds — and a final remainder after a
      // previous partial — must name the exact amount in paise.
      if (isPartialRefund || previousRefundPaise > 0) {
        refundOptions.amount = requestedAmount;
      }

      refundResult = await razorpay.payments.refund(providerPaymentId, refundOptions) as unknown as Record<string, unknown>;
    } catch (razorpayError) {
      const message = razorpayError instanceof Error ? razorpayError.message : "Razorpay refund failed";
      return actionError(`Razorpay refund failed: ${message}`);
    }

    // PAY-05: verify the provider refund object before recording anything.
    // Razorpay refund statuses: "pending" | "processed". Amount is paise;
    // compare as integers when present.
    const refundId = String(refundResult?.id ?? "");
    const refundStatusValue = String(refundResult?.status ?? "").toLowerCase();
    const refundAmountRaw = refundResult?.amount;
    const refundAmountValue =
      refundAmountRaw === undefined || refundAmountRaw === null
        ? null
        : Math.round(Number(refundAmountRaw));
    if (!refundId || !["processed", "pending"].includes(refundStatusValue)) {
      console.error("[admin-payments] provider refund response rejected", {
        paymentId,
        providerPaymentId,
        refundId: refundId || null,
        refundStatus: refundStatusValue || null,
      });
      return actionError(
        "Razorpay did not confirm the refund (unexpected response). Payment status was not changed — verify the refund at the provider before retrying."
      );
    }
    // Partial refunds must prove the exact requested amount came back;
    // full refunds keep the legacy tolerance for a missing amount field.
    const refundAmountMismatch = isPartialRefund
      ? refundAmountValue !== requestedAmount
      : refundAmountValue !== null && refundAmountValue !== requestedAmount;
    if (refundAmountMismatch) {
      console.error("[admin-payments] provider refund amount mismatch", {
        paymentId,
        providerPaymentId,
        refundId,
        refundStatus: refundStatusValue,
        refundAmount: refundAmountValue,
        expectedAmount: requestedAmount,
        isPartialRefund,
      });
      return actionError(
        isPartialRefund
          ? "Razorpay refund amount does not match the requested partial refund amount. Payment status was not changed — reconcile with the provider before retrying."
          : "Razorpay refund amount does not match the original payment amount. Payment status was not changed — reconcile with the provider before retrying."
      );
    }

    const recordedRefundAmountPaise =
      previousRefundPaise + (refundAmountValue ?? requestedAmount);

    // PAY-05 partial refund: money moves, but the payment stays "completed"
    // and course access is NOT revoked. refundAmount accumulates across
    // partial refunds; only a cumulative full refund follows the path below.
    if (isPartialRefund) {
      const partialRefundAmount = refundAmountValue ?? requestedAmount;
      try {
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.payments,
          rowId: paymentId,
          data: {
            status: "completed",
            updatedAt: new Date().toISOString(),
            refundId,
            refundAmount: cumulativeRefundPaise,
          },
        });
      } catch (dbError) {
        console.error("[admin-payments] partial refund succeeded at provider but DB update failed", {
          paymentId,
          providerPaymentId,
          refundId,
          refundStatus: refundStatusValue,
          refundAmount: partialRefundAmount,
          cumulativeRefundAmount: cumulativeRefundPaise,
          reason: dbError instanceof Error ? dbError.message : "unknown error",
        });
        await writeAuditLog({
          actorId: caller.$id,
          actorName: caller.name,
          action: "payment.partial_refund_db_update_failed",
          entity: "payment",
          entityId: paymentId,
          metadata: {
            previousStatus: currentStatus,
            newStatus: "completed",
            amount: existing.amount,
            refundId,
            refundAmount: partialRefundAmount,
            cumulativeRefundAmount: cumulativeRefundPaise,
            refundStatus: refundStatusValue,
            dbUpdateFailed: true,
            reason,
            courseId: existing.courseId,
            userId: existing.userId,
          },
        });
        return actionError(
          `Partial refund ${refundId} was processed by Razorpay but could not be recorded. Do not re-issue the refund — reconcile payment ${paymentId} manually.`
        );
      }

      try {
        await createNotificationEntry({
          userId,
          type: "payment.partial_refund",
          title: "Partial Refund Processed",
          body: `A partial refund of ₹${partialRefundAmount / 100} has been processed for your payment. Refund ID: ${refundId}. Your course access remains unchanged. The amount will be credited to your original payment method within 5-10 business days.`,
          link: "/app/billing",
        });
      } catch {
        // Non-critical
      }

      await writeAuditLog({
        actorId: caller.$id,
        actorName: caller.name,
        action: "payment.partial_refund",
        entity: "payment",
        entityId: paymentId,
        metadata: {
          previousStatus: currentStatus,
          newStatus: "completed",
          amount: existing.amount,
          refundId,
          refundAmount: partialRefundAmount,
          cumulativeRefundAmount: cumulativeRefundPaise,
          refundStatus: refundStatusValue,
          reason: reason || "Admin-initiated partial refund",
          courseId: existing.courseId,
          userId: existing.userId,
        },
      });

      revalidatePath("/admin/payments");
      revalidatePath("/admin");
      revalidatePath("/app/billing");

      return actionSuccess(
        `Partial refund processed successfully. Refund ID: ${refundId}`
      );
    }

    // Update payment status to refunded. PAY-05: if the provider refund
    // succeeded but this write fails, preserve the refundId in the audit log
    // so the refund is never blindly re-issued.
    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.payments,
        rowId: paymentId,
        data: {
          status: "refunded",
          updatedAt: new Date().toISOString(),
          refundId,
          refundAmount: recordedRefundAmountPaise,
        },
      });
    } catch (dbError) {
      console.error("[admin-payments] refund succeeded at provider but DB update failed", {
        paymentId,
        providerPaymentId,
        refundId,
        refundStatus: refundStatusValue,
        refundAmount: refundAmountValue,
        reason: dbError instanceof Error ? dbError.message : "unknown error",
      });
      try {
        const { user } = await requireRole(["admin"]);
        await tablesDB.createRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.auditLogs,
          rowId: ID.unique(),
          data: {
            actorId: user.$id,
            actorName: user.name || "Admin",
            action: "payment.refunded_db_update_failed",
            entity: "payment",
            entityId: paymentId,
            metadata: JSON.stringify({
              previousStatus: currentStatus,
              newStatus: "refunded",
              amount: existing.amount,
              refundId,
              refundAmount: recordedRefundAmountPaise,
              refundStatus: refundStatusValue,
              dbUpdateFailed: true,
              reason,
              courseId: existing.courseId,
              userId: existing.userId,
            }),
            createdAt: new Date().toISOString(),
          },
        });
      } catch {
        // RefundId is already in the console.error above; audit is best-effort here.
      }
      return actionError(
        `Refund ${refundId} was processed by Razorpay but could not be recorded. Do not re-issue the refund — reconcile payment ${paymentId} manually.`
      );
    }

    // Deactivate enrollment (full refunds only — partial refunds returned above)
    if (courseId && userId) {
      try {
        const enrollments = await tablesDB.listRows({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.enrollments,
          queries: [
            Query.equal("courseId", [courseId]),
            Query.equal("userId", [userId]),
            Query.equal("isActive", [true]),
          ],
        });

        for (const enrollment of enrollments.rows) {
          await tablesDB.updateRow({
            databaseId: APPWRITE_CONFIG.databaseId,
            tableId: APPWRITE_CONFIG.tables.enrollments,
            rowId: enrollment.$id,
            data: {
              isActive: false,
              status: "cancelled",
            },
          });
        }
      } catch {
        // Non-critical
      }
    }

    // PAY-04: restore one coupon use on refund success (best-effort). Only
    // when usage was actually recorded for this payment; guarded at >0.
    try {
      const couponCode = String(existing.couponCode ?? "").trim().toUpperCase();
      const couponUsageRecorded =
        existing.couponUsageRecorded === true ||
        existing.couponUsageRecorded === "true" ||
        existing.couponUsageRecorded === 1;
      if (couponCode && couponUsageRecorded) {
        const couponResult = await tablesDB.listRows({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.coupons,
          queries: [Query.equal("code", [couponCode]), Query.limit(1)],
        });
        const coupon = couponResult.rows[0] as Record<string, unknown> | undefined;
        if (coupon && typeof coupon.$id === "string" && coupon.$id.length > 0) {
          const usedCount = Number(coupon.usedCount ?? 0);
          if (Number.isFinite(usedCount) && usedCount > 0) {
            await tablesDB.updateRow({
              databaseId: APPWRITE_CONFIG.databaseId,
              tableId: APPWRITE_CONFIG.tables.coupons,
              rowId: coupon.$id,
              data: { usedCount: usedCount - 1 },
            });
          }
        } else {
          console.warn("[admin-payments] coupon not found for refund restore", {
            paymentId,
            couponCode,
          });
        }
      }
    } catch (couponRestoreError) {
      console.error("[admin-payments] coupon restore on refund failed", {
        paymentId,
        couponCode: String(existing.couponCode ?? ""),
        reason: couponRestoreError instanceof Error ? couponRestoreError.message : "unknown error",
      });
    }

    // Notify the user about the refund
    try {
      await createNotificationEntry({
        userId,
        type: "payment.refunded",
        title: "Payment Refunded",
        body: `Your payment of ₹${originalAmount / 100} has been refunded. Refund ID: ${String((refundResult as Record<string, unknown>)?.id ?? "N/A")}. The amount will be credited to your original payment method within 5-10 business days.`,
        link: "/app/billing",
      });
    } catch {
      // Non-critical
    }

    // Write audit log
    try {
      const { user } = await requireRole(["admin"]);
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.auditLogs,
        rowId: ID.unique(),
        data: {
          actorId: user.$id,
          actorName: user.name || "Admin",
          action: "payment.refunded",
          entity: "payment",
          entityId: paymentId,
          metadata: JSON.stringify({
            previousStatus: currentStatus,
            newStatus: "refunded",
            amount: existing.amount,
            refundId: String((refundResult as Record<string, unknown>)?.id ?? ""),
            refundAmount: recordedRefundAmountPaise,
            reason: reason || "Admin-initiated refund",
            courseId: existing.courseId,
            userId: existing.userId,
          }),
          createdAt: new Date().toISOString(),
        },
      });
    } catch {
      // Non-critical
    }

    revalidatePath("/admin/payments");
    revalidatePath("/admin");
    revalidatePath("/app/billing");

    return actionSuccess(`Refund processed successfully. Refund ID: ${String((refundResult as Record<string, unknown>)?.id ?? "N/A")}`);
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to process refund.");
  }
}

/**
 * Send a payment reminder notification to a user with a pending/failed payment.
 */
export async function sendPaymentReminderAction(formData: FormData): Promise<ActionResult<string>> {
  await requireRole(["admin"]);

  const paymentId = String(formData.get("paymentId") ?? "").trim();

  if (!paymentId) {
    return actionError("Payment ID is required.");
  }

  const { tablesDB } = await createAdminClient();

  try {
    const existing = await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.payments,
      rowId: paymentId,
    }).catch(() => null) as Record<string, unknown> | null;

    if (!existing) {
      return actionError("Payment record not found.");
    }

    const currentStatus = String(existing.status ?? "");
    if (currentStatus !== "pending" && currentStatus !== "failed") {
      return actionError(`Cannot send reminder for a payment with status "${currentStatus}". Only pending or failed payments qualify.`);
    }

    const userId = String(existing.userId ?? "");
    const courseId = String(existing.courseId ?? "");
    const amount = Number(existing.amount ?? 0) / 100;

    if (!userId) {
      return actionError("No user associated with this payment.");
    }

    // Resolve course title
    let courseTitle = "your course";
    if (courseId) {
      try {
        const courseRow = await tablesDB.getRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.courses,
          rowId: courseId,
        }).catch(() => null) as Record<string, unknown> | null;
        if (courseRow && typeof courseRow.title === "string") {
          courseTitle = courseRow.title;
        }
      } catch {
        // Use default
      }
    }

    const reminderMessage = currentStatus === "pending"
      ? `Hi! This is a friendly reminder that your payment of ₹${amount} for "${courseTitle}" is still pending. Please complete the payment to access your course content.`
      : `Hi! Your previous payment of ₹${amount} for "${courseTitle}" did not go through. Please try purchasing the course again to continue learning.`;

    await createNotificationEntry({
      userId,
      type: "payment.reminder",
      title: currentStatus === "pending" ? "Payment Pending — Reminder" : "Payment Failed — Please Retry",
      body: reminderMessage,
      link: `/courses/${courseId}`,
    });

    // Write audit log
    try {
      const { user } = await requireRole(["admin"]);
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.auditLogs,
        rowId: ID.unique(),
        data: {
          actorId: user.$id,
          actorName: user.name || "Admin",
          action: "payment.reminder_sent",
          entity: "payment",
          entityId: paymentId,
          metadata: JSON.stringify({
            paymentStatus: currentStatus,
            amount: existing.amount,
            courseId,
            userId,
          }),
          createdAt: new Date().toISOString(),
        },
      });
    } catch {
      // Non-critical
    }

    revalidatePath("/admin/payments");

    return actionSuccess("Payment reminder sent successfully.");
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to send payment reminder.");
  }
}

/**
 * PAY-03: admin-triggered sweep that recovers locally "failed" payments the
 * provider actually captured. Bounded inside the helper (50/page x 5 pages).
 * Returns the number of payments reconciled to "completed".
 */
export async function reconcileFailedPaymentsAction(
  _formData?: FormData
): Promise<ActionResult<number>> {
  void _formData;
  const { user } = await requireRole(["admin"]);

  const { tablesDB } = await createAdminClient();

  try {
    const reconciledCount = await reconcileCapturedAfterTerminal(tablesDB);

    await writeAuditLog({
      actorId: user.$id,
      actorName: user.name,
      action: "payment.failed_reconciled",
      entity: "payment",
      entityId: "failed_payments",
      metadata: { reconciledCount },
    });

    revalidatePath("/admin/payments");
    revalidatePath("/admin");
    revalidatePath("/app/courses");
    revalidatePath("/app/dashboard");

    return actionSuccess(reconciledCount);
  } catch (error) {
    return actionError(
      error instanceof Error ? error.message : "Failed to reconcile failed payments."
    );
  }
}
