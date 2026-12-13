import { NextResponse } from "next/server";
import { z } from "zod";

import { getApiUser } from "@amarbhaiya/server/appwrite/api-auth";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import {
  createResourceOrder,
  ResourcePaymentError,
} from "@amarbhaiya/server/payments/resource-payment";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";

export const runtime = "nodejs";

const createOrderSchema = z.object({
  resourceId: z.string().min(1),
  currency: z
    .string()
    .length(3)
    .default("INR")
    .transform((v) => v.toUpperCase())
    .refine((v) => v === "INR", { message: "Only INR is supported" }),
  // LMS-11 v1: coupons are not supported for resource purchases (coupon
  // redemption is tied to `payments` rows). Reject explicitly instead of
  // silently charging full price.
  couponCode: z.string().optional(),
});

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rlKey = `${getRateLimitKey(request)}:resource-create-order:${user.$id}`;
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
  const parsed = createOrderSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 }
    );
  }

  if (parsed.data.couponCode && parsed.data.couponCode.trim().length > 0) {
    return NextResponse.json(
      { error: "Coupons are not supported for resource purchases yet." },
      { status: 400 }
    );
  }

  try {
    const { tablesDB } = await createAdminClient();
    const order = await createResourceOrder({
      tablesDB,
      userId: user.$id,
      resourceId: parsed.data.resourceId,
      currency: parsed.data.currency,
    });
    return NextResponse.json(order);
  } catch (error) {
    if (error instanceof ResourcePaymentError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[Resource Create Order]", error);
    return NextResponse.json({ error: "Failed to create Razorpay order." }, { status: 500 });
  }
}
