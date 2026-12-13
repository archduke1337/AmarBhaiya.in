import { Query } from "node-appwrite";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { reconcileCoursePayment } from "@amarbhaiya/server/payments/course-payment";
import { getRazorpayClient, verifyRazorpayPaymentSignature } from "@amarbhaiya/server/payments/razorpay";
import { revalidateEach } from "@/lib/utils/revalidate";
import { recordCouponUsageForPayment } from "@amarbhaiya/server/payments/coupon-usage";

import { getApiUser } from "@amarbhaiya/server/appwrite/api-auth";

export const runtime = "nodejs";

const verifyPaymentSchema = z.object({
  courseId: z.string().min(1).optional(),
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
});

type PaymentRow = {
  $id: string;
  userId?: string;
  courseId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  couponCode?: string | null;
  providerPaymentId?: string | null;
};

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rlKey = `${getRateLimitKey(request)}:verify:${user.$id}`;
  const rateLimit = await checkRateLimit(rlKey, 10);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = verifyPaymentSchema.safeParse(json);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 }
    );
  }

  // PAY-01: signature verification reads Razorpay credentials and throws on
  // missing config — surface that as a 500 JSON error, not an unhandled throw.
  let signatureValid: boolean;
  try {
    signatureValid = verifyRazorpayPaymentSignature({
      orderId: parsed.data.orderId,
      paymentId: parsed.data.paymentId,
      signature: parsed.data.signature,
    });
  } catch (error) {
    console.error("[Razorpay Verify] signature verification unavailable", {
      orderId: parsed.data.orderId,
      paymentId: parsed.data.paymentId,
      reason: error instanceof Error ? error.message : "configuration error",
    });
    return NextResponse.json(
      { error: "Payment verification is temporarily unavailable." },
      { status: 500 }
    );
  }
  if (!signatureValid) {
    return NextResponse.json({ error: "Invalid payment signature" }, { status: 400 });
  }

  try {
    const { tablesDB } = await createAdminClient();
    const paymentRows = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.payments,
      queries: [
        Query.equal("providerRef", [parsed.data.orderId]),
        Query.orderDesc("$createdAt"),
        Query.limit(2),
      ],
    });

    const existingPayment = paymentRows.rows[0] as PaymentRow | undefined;
    if (!existingPayment) {
      return NextResponse.json(
        { error: "Payment session not found." },
        { status: 404 }
      );
    }

    if (
      typeof existingPayment.userId !== "string" ||
      existingPayment.userId.length === 0 ||
      existingPayment.userId !== user.$id
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const existingStatus =
      typeof existingPayment.status === "string" ? existingPayment.status : "pending";
    // PAY-03: "refunded" is always terminal. A "failed" row may recover below
    // ONLY if the provider fetch proves the payment was captured for the
    // exact local amount/currency.
    if (existingStatus === "refunded") {
      return NextResponse.json(
        { error: "This payment can no longer be verified." },
        { status: 409 }
      );
    }

    if (typeof existingPayment.courseId !== "string" || !existingPayment.courseId) {
      return NextResponse.json({ error: "Payment course is missing." }, { status: 409 });
    }

    // PAY-01: never trust the client callback alone — fetch the provider
    // payment and require captured + exact integer-paise amount + currency
    // match against the local row BEFORE reconciling. No reconcile on mismatch.
    let providerPayment: { status?: unknown; amount?: unknown; currency?: unknown };
    try {
      providerPayment = (await getRazorpayClient().payments.fetch(parsed.data.paymentId)) as {
        status?: unknown;
        amount?: unknown;
        currency?: unknown;
      };
    } catch (error) {
      console.error("[Razorpay Verify] provider payment fetch failed", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        reason: error instanceof Error ? error.message : "fetch failed",
      });
      return NextResponse.json(
        { error: "Could not confirm the payment with the provider. Please try again." },
        { status: 502 }
      );
    }

    const providerStatus = String(providerPayment.status ?? "");
    const providerAmountRaw = Number(providerPayment.amount);
    const providerAmount = Number.isFinite(providerAmountRaw) ? Math.round(providerAmountRaw) : null;
    const providerCurrency = String(providerPayment.currency ?? "").toUpperCase();
    const expectedAmount =
      typeof existingPayment.amount === "number" && Number.isFinite(existingPayment.amount)
        ? Math.round(existingPayment.amount)
        : null;
    const expectedCurrency = String(existingPayment.currency ?? "").toUpperCase() || "INR";

    if (providerStatus !== "captured") {
      console.error("[Razorpay Verify] provider payment not captured", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        providerStatus,
        existingStatus,
      });
      if (existingStatus === "failed") {
        return NextResponse.json(
          { error: "This payment can no longer be verified." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Payment has not been captured yet. Please wait or retry." },
        { status: 402 }
      );
    }

    if (
      expectedAmount === null ||
      providerAmount === null ||
      providerAmount !== expectedAmount ||
      providerCurrency !== expectedCurrency
    ) {
      console.error("[Razorpay Verify] provider payment amount/currency mismatch", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        providerAmount,
        expectedAmount,
        providerCurrency,
        expectedCurrency,
        existingStatus,
      });
      if (existingStatus === "failed") {
        return NextResponse.json(
          { error: "This payment can no longer be verified." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Payment amount could not be verified." },
        { status: 402 }
      );
    }

    // PAY-03: failed rows recover only here — captured + amount/currency match
    // have just been proven against the provider.
    const allowTerminalRecovery = existingStatus === "failed";
    if (allowTerminalRecovery) {
      console.warn("[Razorpay Verify] recovering failed payment from provider capture", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        providerAmount,
        providerCurrency,
      });
    }

    const result = await reconcileCoursePayment({
      tablesDB,
      providerRef: parsed.data.orderId,
      providerPaymentId: parsed.data.paymentId,
      status: "completed",
      userId: user.$id,
      courseId: existingPayment.courseId,
      amount: typeof existingPayment?.amount === "number" ? existingPayment.amount : null,
      currency:
        typeof existingPayment?.currency === "string" && existingPayment.currency.length > 0
          ? existingPayment.currency
          : "INR",
      providerAmount,
      providerCurrency,
      providerStatus,
      allowTerminalRecovery,
    });

    if (result.amountMismatch) {
      console.error("[Razorpay Verify] reconcile amount mismatch", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        providerAmount,
        expectedAmount,
      });
      return NextResponse.json(
        { error: "Payment amount could not be verified." },
        { status: 402 }
      );
    }

    if (result.finalStatus !== "completed") {
      return NextResponse.json(
        { error: "Payment could not be completed." },
        { status: 409 }
      );
    }

    // Coupon redemption is tied to this local payment row and committed
    // atomically with its idempotency marker.
    const storedCouponCode =
      typeof existingPayment?.couponCode === "string" &&
      existingPayment.couponCode.length > 0
        ? existingPayment.couponCode
        : "";
    if (result.paymentId && storedCouponCode && result.finalStatus === "completed") {
      await recordCouponUsageForPayment(tablesDB, {
        paymentId: result.paymentId,
        couponCode: storedCouponCode,
      }).catch((error) => {
        // Payment completion remains authoritative if coupon accounting is
        // retried, but surface the failure instead of swallowing it silently.
        console.error("[Razorpay Verify] coupon usage recording failed", {
          orderId: parsed.data.orderId,
          paymentId: parsed.data.paymentId,
          localPaymentId: result.paymentId,
          couponCode: storedCouponCode,
          reason: error instanceof Error ? error.message : "unknown error",
        });
      });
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

    return NextResponse.json({
      success: true,
      courseId: result.courseId,
      courseSlug: result.courseSlug,
      enrollmentCreated: result.enrollmentCreated,
      enrollmentUpdated: result.enrollmentUpdated,
    });
  } catch (error) {
    console.error("[Razorpay Verify]", error);
    return NextResponse.json(
      { error: "Failed to verify Razorpay payment." },
      { status: 500 }
    );
  }
}
