import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getApiUser } from "@amarbhaiya/server/appwrite/api-auth";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import {
  findResourcePurchaseByProviderRef,
  reconcileResourcePurchase,
} from "@amarbhaiya/server/payments/resource-payment";
import {
  getRazorpayClient,
  verifyRazorpayPaymentSignature,
} from "@amarbhaiya/server/payments/razorpay";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";

export const runtime = "nodejs";

const verifySchema = z.object({
  resourceId: z.string().min(1).optional(),
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
  couponCode: z.string().optional(),
});

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rlKey = `${getRateLimitKey(request)}:resource-verify:${user.$id}`;
  const rateLimit = await checkRateLimit(rlKey, 10);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)),
        },
      }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = verifySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 }
    );
  }

  // LMS-11 v1: no coupon support for resource purchases (see create-order).
  if (parsed.data.couponCode && parsed.data.couponCode.trim().length > 0) {
    return NextResponse.json(
      { error: "Coupons are not supported for resource purchases yet." },
      { status: 400 }
    );
  }

  // Mirror course verify (PAY-01): config failures surface as 500 JSON.
  let signatureValid: boolean;
  try {
    signatureValid = verifyRazorpayPaymentSignature({
      orderId: parsed.data.orderId,
      paymentId: parsed.data.paymentId,
      signature: parsed.data.signature,
    });
  } catch (error) {
    console.error("[Resource Verify] signature verification unavailable", {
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
    const existing = await findResourcePurchaseByProviderRef(
      tablesDB,
      parsed.data.orderId,
      parsed.data.paymentId
    );
    if (!existing) {
      return NextResponse.json({ error: "Payment session not found." }, { status: 404 });
    }

    if (
      typeof existing.userId !== "string" ||
      existing.userId.length === 0 ||
      existing.userId !== user.$id
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const existingStatus =
      typeof existing.status === "string" ? existing.status : "pending";
    if (existingStatus === "refunded") {
      return NextResponse.json(
        { error: "This payment can no longer be verified." },
        { status: 409 }
      );
    }

    if (typeof existing.resourceId !== "string" || !existing.resourceId) {
      return NextResponse.json({ error: "Payment resource is missing." }, { status: 409 });
    }
    if (parsed.data.resourceId && parsed.data.resourceId !== existing.resourceId) {
      return NextResponse.json({ error: "Payment resource mismatch." }, { status: 400 });
    }

    // PAY-01 pattern: fetch the provider payment and require captured +
    // exact paise amount + INR currency before reconciling.
    let providerPayment: { status?: unknown; amount?: unknown; currency?: unknown };
    try {
      providerPayment = (await getRazorpayClient().payments.fetch(
        parsed.data.paymentId
      )) as { status?: unknown; amount?: unknown; currency?: unknown };
    } catch (error) {
      console.error("[Resource Verify] provider payment fetch failed", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        reason: error instanceof Error ? error.message : "fetch failed",
      });
      return NextResponse.json(
        {
          error:
            "Could not confirm the payment with the provider. Please try again.",
        },
        { status: 502 }
      );
    }

    const providerStatus = String(providerPayment.status ?? "");
    const providerAmountRaw = Number(providerPayment.amount);
    const providerAmount = Number.isFinite(providerAmountRaw)
      ? Math.round(providerAmountRaw)
      : null;
    const providerCurrency = String(providerPayment.currency ?? "").toUpperCase();
    const expectedAmount =
      typeof existing.amount === "number" && Number.isFinite(existing.amount)
        ? Math.round(existing.amount)
        : null;

    if (providerStatus !== "captured") {
      console.error("[Resource Verify] provider payment not captured", {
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
      providerCurrency !== "INR"
    ) {
      console.error("[Resource Verify] provider payment amount/currency mismatch", {
        orderId: parsed.data.orderId,
        paymentId: parsed.data.paymentId,
        providerAmount,
        expectedAmount,
        providerCurrency,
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

    const result = await reconcileResourcePurchase({
      tablesDB,
      providerRef: parsed.data.orderId,
      providerPaymentId: parsed.data.paymentId,
      status: "completed",
      userId: user.$id,
      resourceId: existing.resourceId,
      amount: expectedAmount,
      providerAmount,
      providerCurrency,
      providerStatus,
      // PAY-03: failed rows recover only after the captured/amount proof above.
      allowTerminalRecovery: existingStatus === "failed",
    });

    if (result.amountMismatch) {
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

    revalidatePath("/app/notes");

    return NextResponse.json({
      success: true,
      resourceId: result.resourceId,
      purchaseId: result.purchaseId,
    });
  } catch (error) {
    console.error("[Resource Verify]", error);
    return NextResponse.json(
      { error: "Failed to verify Razorpay payment." },
      { status: 500 }
    );
  }
}
