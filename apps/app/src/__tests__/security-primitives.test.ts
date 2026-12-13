process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT ??= "https://cloud.appwrite.io/v1";
process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID ??= "test-project";
process.env.UPLOAD_SIGNING_SECRET ??= "test-upload-secret";
process.env.QUIZ_TOKEN_SECRET ??= "test-quiz-secret";
process.env.APPWRITE_API_KEY ??= "test-api-key";

import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { parseModerationDurationMs } from "@amarbhaiya/server/moderation-enforcement";
import { toNotificationActionUrl } from "@amarbhaiya/server/lib/utils/url";
import { signUploadBinding, verifyUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";

describe("ADM-06 upload binding (sign/verify)", () => {
  const input = { userId: "u1", targetType: "lesson", targetId: "l1" };

  it("verifies a freshly signed token for the same user/target", () => {
    const token = signUploadBinding(input);
    expect(verifyUploadBinding(token, input)).toBe(true);
  });

  it("rejects a token presented for a foreign target (cross-instructor attach)", () => {
    const token = signUploadBinding(input);
    expect(
      verifyUploadBinding(token, { userId: "u1", targetType: "lesson", targetId: "other-lesson" })
    ).toBe(false);
    expect(
      verifyUploadBinding(token, { userId: "attacker", targetType: "lesson", targetId: "l1" })
    ).toBe(false);
  });

  it("rejects tampered and expired tokens", () => {
    const token = signUploadBinding(input);
    const [payload, sig] = token.split(".");
    expect(verifyUploadBinding(`${payload}.${sig}x`, input)).toBe(false);
    expect(verifyUploadBinding("not-a-token", input)).toBe(false);

    // Forge an expired token by signing with an old exp via direct HMAC.
    // Forge with the real secret to prove expiry (not signature) is the blocker.
    const expiredPayload = Buffer.from(
      JSON.stringify({ u: "u1", t: "lesson", i: "l1", exp: Date.now() - 1000 }),
      "utf8"
    ).toString("base64url");
    const sig2 = createHmac("sha256", "test-upload-secret").update(expiredPayload).digest("base64url");
    expect(verifyUploadBinding(`${expiredPayload}.${sig2}`, input)).toBe(false);
  });
});

describe("ADM-03 moderation duration parsing", () => {
  it("parses common durations", () => {
    expect(parseModerationDurationMs("30m")).toBe(30 * 60_000);
    expect(parseModerationDurationMs("1h")).toBe(3_600_000);
    expect(parseModerationDurationMs("24h")).toBe(24 * 3_600_000);
    expect(parseModerationDurationMs("7 days")).toBe(7 * 86_400_000);
  });

  it("treats empty/garbage as permanent (null)", () => {
    expect(parseModerationDurationMs("")).toBeNull();
    expect(parseModerationDurationMs("forever")).toBeNull();
    expect(parseModerationDurationMs("0h")).toBeNull();
  });
});

describe("ADM-01 notification action URLs are internal-only", () => {
  it("accepts internal paths", () => {
    expect(toNotificationActionUrl("/app/quiz/q1")).toMatch(/\/app\/quiz\/q1$/);
  });

  it("rejects external, protocol-relative and backslash URLs", () => {
    expect(toNotificationActionUrl("https://evil.example/phish")).toBe("");
    expect(toNotificationActionUrl("//evil.example/phish")).toBe("");
    expect(toNotificationActionUrl("/\\evil.example")).toBe("");
    expect(toNotificationActionUrl("")).toBe("");
  });
});

describe("AUTH-03 rate limiter fail-closed on Redis outage for sensitive keys", () => {
  it("blocks auth keys but allows normal keys when Redis fetch fails", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("redis down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { checkRateLimit } = await import("@amarbhaiya/server/rate-limiter");

    const authResult = await checkRateLimit("auth:login:203.0.113.1", 5);
    expect(authResult.allowed).toBe(false);

    const verifyResult = await checkRateLimit("203.0.113.1:verify:u1", 10);
    expect(verifyResult.allowed).toBe(false);

    const normalResult = await checkRateLimit("public:content:203.0.113.2", 30);
    expect(normalResult.allowed).toBe(true);

    fetchSpy.mockRestore();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });
});

describe("LMS-07 quiz start token", () => {
  it("verifies a fresh token and rejects tampered/foreign tokens", async () => {
    const { createQuizStartToken, verifyQuizStartToken } = await import("@amarbhaiya/server/quiz-token");

    const token = createQuizStartToken("quiz1", "user1");
    expect(token).toBeTruthy();
    expect(token.split(".")).toHaveLength(2);

    const ok = verifyQuizStartToken({
      token,
      quizId: "quiz1",
      userId: "user1",
      timeLimitMinutes: 10,
    });
    expect(ok).toBeNull();

    // Wrong user (token sharing / replay against another student)
    const wrongUser = verifyQuizStartToken({
      token,
      quizId: "quiz1",
      userId: "user2",
      timeLimitMinutes: 10,
    });
    expect(wrongUser).toBeTruthy();

    // Tampered signature
    const tampered = `${token.split(".")[0]}.invalidsignatureinvalidsignature12`;
    const badSig = verifyQuizStartToken({
      token: tampered,
      quizId: "quiz1",
      userId: "user1",
      timeLimitMinutes: 10,
    });
    expect(badSig).toBeTruthy();
  });
});
