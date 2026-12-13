import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { ID } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { reconcileCoursePayment } from "@amarbhaiya/server/payments/course-payment";
import { recordCouponUsageForPayment } from "@amarbhaiya/server/payments/coupon-usage";
import {
  findResourcePurchaseByProviderRef,
  reconcileResourcePurchase,
  RESOURCE_ORDER_KIND,
} from "@amarbhaiya/server/payments/resource-payment";
import {
  getRazorpayClient,
  verifyRazorpayWebhookSignature,
} from "@amarbhaiya/server/payments/razorpay";
import { revalidateEach } from "@/lib/utils/revalidate";

export const runtime = "nodejs";

type PaymentStatus = "pending" | "completed" | "failed" | "refunded";

type RazorpayPaymentEntity = {
  id: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  refund_status?: "null" | "partial" | "full";
  amount_refunded?: number;
  notes?: Record<string, string>;
};

type RazorpayRefundEntity = {
  id?: string;
  payment_id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
};

function mapRazorpayStatus(event: string, paymentStatus?: string): PaymentStatus {
  // Event names are authoritative. A fetched payment can still be reported
  // as captured while its refund webhook is being delivered.
  if (
    event === "payment.refunded" ||
    event === "refund.created" ||
    event === "refund.processed"
  ) {
    return "refunded";
  }

  if (event === "payment.captured" || paymentStatus === "captured") {
    return "completed";
  }

  if (event === "payment.failed" || paymentStatus === "failed") {
    return "failed";
  }

  return "pending";
}

function parseWebhookPayment(rawBody: string): {
  event: string;
  payment: RazorpayPaymentEntity | null;
  refund: RazorpayRefundEntity | null;
} {
  const parsed = JSON.parse(rawBody) as {
    event?: string;
    payload?: {
      payment?: { entity?: RazorpayPaymentEntity };
      refund?: { entity?: RazorpayRefundEntity };
    };
  };

  return {
    event: parsed.event ?? "",
    payment: parsed.payload?.payment?.entity ?? null,
    refund: parsed.payload?.refund?.entity ?? null,
  };
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");

  if (!signature || !verifyRazorpayWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 400 });
  }

  // PAY-03: persist every verified webhook event before any processing —
  // including partial-refund, amount-mismatch, and ignored-transition cases
  // that are acknowledged with 200 below. Logging is best-effort: a store
  // failure (e.g. table not provisioned yet) must never fail the webhook.
  try {
    const parsedEvent = JSON.parse(rawBody) as {
      event?: string;
      payload?: {
        payment?: { entity?: RazorpayPaymentEntity };
        refund?: { entity?: RazorpayRefundEntity };
      };
    };
    const eventName = parsedEvent.event ?? "";
    const payloadPaymentId =
      parsedEvent.payload?.payment?.entity?.id ??
      parsedEvent.payload?.refund?.entity?.payment_id ??
      null;
    const payloadProviderRef =
      parsedEvent.payload?.payment?.entity?.order_id ??
      parsedEvent.payload?.refund?.entity?.order_id ??
      payloadPaymentId ??
      "unknown";
    const { tablesDB } = await createAdminClient();
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.webhookEvents,
      rowId: ID.unique(),
      data: {
        providerRef: payloadProviderRef,
        providerPaymentId: payloadPaymentId ?? "",
        event: eventName || "unknown",
        status: mapRazorpayStatus(eventName, parsedEvent.payload?.payment?.entity?.status),
        rawPayload: rawBody,
        processedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.warn("[Razorpay Webhook] webhook_events logging failed", {
      reason: error instanceof Error ? error.message : "unknown error",
    });
  }

  try {
    const { event, payment: payloadPayment, refund } = parseWebhookPayment(rawBody);
    const providerPaymentId = payloadPayment?.id ?? refund?.payment_id ?? null;
    let payment = payloadPayment;

    // Refund payloads commonly contain only payment_id. Fetch the provider
    // payment so legacy local rows can still be resolved by their order ID.
    if (providerPaymentId && (!payment?.order_id || event.startsWith("refund."))) {
      try {
        const providerPayment = await getRazorpayClient().payments.fetch(providerPaymentId);
        payment = {
          ...payment,
          id: providerPayment.id,
          order_id: providerPayment.order_id,
          amount: Number(providerPayment.amount),
          currency: providerPayment.currency,
          status: providerPayment.status,
          refund_status: providerPayment.refund_status,
          amount_refunded: providerPayment.amount_refunded,
          notes: providerPayment.notes as Record<string, string> | undefined,
        };
      } catch (error) {
        if (!payment?.order_id) {
          console.warn(
            `[Razorpay Webhook] Could not fetch payment ${providerPaymentId}:`,
            error instanceof Error ? error.message : error
          );
        }
      }
    }

    const providerRef = payment?.order_id ?? refund?.order_id ?? providerPaymentId;
    if (!providerRef) {
      return NextResponse.json({ received: true });
    }

    const status = mapRazorpayStatus(event, payment?.status);
    if (
      status === "refunded" &&
      payment?.refund_status !== "full" &&
      !(typeof refund?.amount === "number" && typeof payment?.amount === "number" && refund.amount >= payment.amount) &&
      !(typeof payment?.amount_refunded === "number" && typeof payment?.amount === "number" && payment.amount_refunded >= payment.amount)
    ) {
      // A partial refund must not revoke course access in a full-refund-only model.
      // PAY-03: minimal webhook event persistence (structured log, no schema change).
      console.warn("[webhook-ignored]", {
        providerRef,
        providerPaymentId: providerPaymentId ?? null,
        event,
        reason: "partial_refund_ignored",
        requestedStatus: status,
        refundStatus: payment?.refund_status ?? null,
      });
      return NextResponse.json({ received: true, status: "partial_refund_ignored" });
    }

    const notes = payment?.notes ?? {};
    const userId = notes.userId;
    const courseId = notes.courseId;

    const { tablesDB } = await createAdminClient();

    // LMS-11: standalone-resource orders carry kind/resourceId notes (and a
    // resource_purchases row keyed by providerRef). Reconcile those here —
    // never through the course payments path — so captured grants access
    // and full refunds revoke it (partial refunds are ignored above).
    const notesResourceId =
      typeof notes.resourceId === "string" && notes.resourceId.length > 0
        ? notes.resourceId
        : null;
    const isResourceOrder =
      notes.kind === RESOURCE_ORDER_KIND ||
      (Boolean(notesResourceId) && !courseId) ||
      Boolean(
        await findResourcePurchaseByProviderRef(
          tablesDB,
          providerRef,
          providerPaymentId
        ).catch(() => null)
      );
    if (isResourceOrder) {
      const resourceResult = await reconcileResourcePurchase({
        tablesDB,
        providerRef,
        providerPaymentId,
        status,
        userId,
        resourceId: notesResourceId,
        amount: payment?.amount ?? refund?.amount,
        providerAmount: payment?.amount ?? refund?.amount ?? null,
        providerCurrency: payment?.currency ?? refund?.currency ?? null,
        providerStatus: payment?.status ?? null,
      });

      if (!resourceResult.paymentFound && status === "completed") {
        console.error(
          `[Razorpay Webhook] No local resource purchase row for providerRef ${providerRef} — returning 500 for retry`
        );
        return NextResponse.json(
          { error: "Resource purchase row not found, retry later" },
          { status: 500 }
        );
      }
      if (resourceResult.amountMismatch) {
        console.warn("[webhook-ignored]", {
          providerRef,
          providerPaymentId: providerPaymentId ?? null,
          purchaseId: resourceResult.purchaseId,
          event,
          reason: "amount_mismatch",
          requestedStatus: status,
          finalStatus: resourceResult.finalStatus,
        });
        return NextResponse.json({
          received: true,
          status,
          kind: RESOURCE_ORDER_KIND,
          ignored: "amount_mismatch",
        });
      }
      if (resourceResult.finalStatus !== status) {
        console.warn("[webhook-ignored]", {
          providerRef,
          providerPaymentId: providerPaymentId ?? null,
          purchaseId: resourceResult.purchaseId,
          event,
          reason: "transition_ignored",
          requestedStatus: status,
          finalStatus: resourceResult.finalStatus,
          paymentFound: resourceResult.paymentFound,
        });
      }

      revalidatePath("/app/notes");
      return NextResponse.json({ received: true, status, kind: RESOURCE_ORDER_KIND });
    }

    const result = await reconcileCoursePayment({
      tablesDB,
      providerRef,
      providerPaymentId,
      status,
      userId,
      courseId,
      accessModel: notes.accessModel,
      amount: payment?.amount ?? refund?.amount,
      currency: payment?.currency ?? refund?.currency,
      // PAY-02: provider-reported amounts for mismatch blocking in reconcile.
      providerAmount: payment?.amount ?? refund?.amount ?? null,
      providerCurrency: payment?.currency ?? refund?.currency ?? null,
      providerStatus: payment?.status ?? null,
    });

    // Critical: if payment was captured but no local row exists, return 500 so Razorpay retries
    // instead of silently dropping the paid enrollment.
    if (!result.paymentFound && status === "completed") {
      console.error(`[Razorpay Webhook] No local payment row for providerRef ${providerRef} — returning 500 for retry`);
      return NextResponse.json(
        { error: "Payment row not found, retry later" },
        { status: 500 }
      );
    }

    // PAY-03: minimal webhook event persistence (structured log, no schema
    // change) for events we acknowledge with 200 but do not apply — ignored
    // terminal transitions and PAY-02 amount mismatches.
    if (result.amountMismatch) {
      console.warn("[webhook-ignored]", {
        providerRef,
        providerPaymentId: providerPaymentId ?? null,
        paymentId: result.paymentId,
        event,
        reason: "amount_mismatch",
        requestedStatus: status,
        finalStatus: result.finalStatus,
        providerAmount: payment?.amount ?? refund?.amount ?? null,
        providerCurrency: payment?.currency ?? refund?.currency ?? null,
      });
      return NextResponse.json({ received: true, status, ignored: "amount_mismatch" });
    }

    if (result.finalStatus !== status) {
      console.warn("[webhook-ignored]", {
        providerRef,
        providerPaymentId: providerPaymentId ?? null,
        paymentId: result.paymentId,
        event,
        reason: "transition_ignored",
        requestedStatus: status,
        finalStatus: result.finalStatus,
        paymentFound: result.paymentFound,
      });
    }

    // Coupon redemption is payment-scoped and safe to retry.
    if (result.paymentId && result.finalStatus === "completed" && status === "completed") {
      const paymentRow = (await tablesDB
        .getRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.payments,
          rowId: result.paymentId,
        })
        .catch(() => null)) as { couponCode?: string } | null;
      const couponCode = typeof paymentRow?.couponCode === "string" ? paymentRow.couponCode : "";
      if (couponCode) {
        await recordCouponUsageForPayment(tablesDB, {
          paymentId: result.paymentId,
          couponCode,
        }).catch((error) => {
          console.error("[Razorpay Webhook] coupon usage recording failed", {
            providerRef,
            providerPaymentId: providerPaymentId ?? null,
            paymentId: result.paymentId,
            reason: error instanceof Error ? error.message : "unknown error",
          });
        });
      }
    }

    revalidatePath("/app/courses");
    revalidatePath("/app/dashboard");
    revalidatePath("/admin/payments");
    revalidatePath("/admin");
    revalidatePath("/instructor");
    revalidatePath("/instructor/earnings");

    if (result.courseId) {
      revalidateEach(getCourseDetailPaths(result.courseId, result.courseSlug ?? ""));
    }

    return NextResponse.json({ received: true, status });
  } catch (error) {
    console.error("[Razorpay Webhook]", error);
    return NextResponse.json(
      { error: "Failed to process Razorpay webhook." },
      { status: 500 }
    );
  }
}
