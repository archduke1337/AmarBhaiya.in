import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

const QUIZ_TIME_LIMIT_GRACE_SECONDS = 30;

function getQuizTokenSecret(): string {
  return (
    process.env.QUIZ_TOKEN_SECRET ??
    process.env.APPWRITE_API_KEY ??
    process.env.RAZORPAY_KEY_SECRET ??
    ""
  );
}

/**
 * Signed start token for timed quizzes:
 * base64url(`${quizId}.${userId}.${issuedAtMs}`) + "." + base64url(HMAC)
 * Issued by the server-rendered quiz page and verified on submit so
 * the elapsed-time check cannot be forged client-side.
 */
export function createQuizStartToken(quizId: string, userId: string): string {
  const secret = getQuizTokenSecret();
  if (!secret) {
    return "";
  }
  const payload = `${quizId}.${userId}.${Date.now()}`;
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${Buffer.from(payload, "utf8").toString("base64url")}.${signature}`;
}

/** Returns an error message, or null when the token is valid/in-window. */
export function verifyQuizStartToken({
  token,
  quizId,
  userId,
  timeLimitMinutes,
}: {
  token: string;
  quizId: string;
  userId: string;
  timeLimitMinutes: number;
}): string | null {
  const secret = getQuizTokenSecret();
  if (!secret) {
    return "This timed quiz cannot be verified right now. Please try again later.";
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }
  const [payloadB64, signature] = parts;
  let payload: string;
  try {
    payload = Buffer.from(payloadB64, "base64url").toString("utf8");
  } catch {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }

  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const signatureBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (
    signatureBuf.length !== expectedBuf.length ||
    !timingSafeEqual(signatureBuf, expectedBuf)
  ) {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }

  const payloadParts = payload.split(".");
  if (payloadParts.length !== 3) {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }
  const [tokenQuizId, tokenUserId, issuedAtRaw] = payloadParts;
  if (tokenQuizId !== quizId || tokenUserId !== userId) {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }

  const issuedAt = Number(issuedAtRaw);
  if (!Number.isFinite(issuedAt)) {
    return "Quiz session has expired. Please reload the quiz and try again.";
  }

  const elapsedSeconds = (Date.now() - issuedAt) / 1000;
  const allowedSeconds = timeLimitMinutes * 60 + QUIZ_TIME_LIMIT_GRACE_SECONDS;
  if (elapsedSeconds < 0 || elapsedSeconds > allowedSeconds) {
    return "Time limit exceeded — this attempt was not recorded.";
  }

  return null;
}
