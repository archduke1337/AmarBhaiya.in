process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT ??= "https://cloud.appwrite.io/v1";
process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID ??= "test-project";
process.env.APPWRITE_API_KEY ??= "test-api-key";

import { describe, expect, it } from "vitest";

const { canTransitionPaymentStatus } = await import("@amarbhaiya/server/payments/course-payment");

describe("PAY-03 payment state machine", () => {
  it("allows the normal lifecycle", () => {
    expect(canTransitionPaymentStatus(null, "pending")).toBe(true);
    expect(canTransitionPaymentStatus("pending", "completed")).toBe(true);
    expect(canTransitionPaymentStatus("pending", "failed")).toBe(true);
    expect(canTransitionPaymentStatus("completed", "refunded")).toBe(true);
  });

  it("keeps refunded always terminal (money returned)", () => {
    expect(canTransitionPaymentStatus("refunded", "completed")).toBe(false);
    expect(canTransitionPaymentStatus("refunded", "completed", true)).toBe(false);
    expect(canTransitionPaymentStatus("refunded", "pending", true)).toBe(false);
  });

  it("blocks failed->completed unless terminal recovery is explicitly allowed", () => {
    expect(canTransitionPaymentStatus("failed", "completed")).toBe(false);
    expect(canTransitionPaymentStatus("failed", "completed", true)).toBe(true);
    // Recovery never resurrects into pending/refunded
    expect(canTransitionPaymentStatus("failed", "pending", true)).toBe(false);
    expect(canTransitionPaymentStatus("failed", "refunded", true)).toBe(false);
  });

  it("forbids backwards/skip transitions", () => {
    expect(canTransitionPaymentStatus("completed", "pending")).toBe(false);
    expect(canTransitionPaymentStatus("completed", "failed")).toBe(false);
    expect(canTransitionPaymentStatus(null, "completed")).toBe(false);
  });

  it("allows idempotent same-status replays (duplicate webhook delivery)", () => {
    expect(canTransitionPaymentStatus("completed", "completed")).toBe(true);
    expect(canTransitionPaymentStatus("pending", "pending")).toBe(true);
    expect(canTransitionPaymentStatus("failed", "failed")).toBe(true);
  });
});
