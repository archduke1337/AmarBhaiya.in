import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

// ── Upload Binding Signature (ADM-06) ────────────────────────────────────────
// Binds a direct-to-Appwrite browser upload to the server-issued upload
// session that authorized it.
//
// Flow (binding v1):
//  1. Token route verifies the caller may manage the target (course /
//     resource / lesson / own avatar), creates the Appwrite JWT, and issues
//     a binding token signed over { user, targetType, targetId, exp }.
//  2. The browser uploads the file directly to Appwrite (fileId chosen by
//     the client) and presents the binding token to the `complete` route.
//  3. The complete route verifies the token (HMAC + expiry + user + target)
//     before finalizing, so an attacker holding their OWN token cannot
//     finalize a file against a foreign target.
//
// Known v1 limitation: the binding token intentionally does not cover the
// client-chosen fileId (the fileId is not known when the token is issued).
// `fileId` is supported in the payload/signature for callers that know it
// up front; when supplied to verify, it must match.

const UPLOAD_BINDING_TTL_MS = 30 * 60 * 1000;

export type UploadBindingSignInput = {
  userId: string;
  targetType: string;
  targetId: string;
  fileId?: string;
};

export type UploadBindingVerifyInput = {
  userId: string;
  targetType: string;
  targetId: string;
  fileId?: string;
};

function getUploadSigningSecret(): string {
  const secret =
    process.env.UPLOAD_SIGNING_SECRET ?? process.env.APPWRITE_API_KEY;
  if (!secret) {
    throw new Error(
      "Missing UPLOAD_SIGNING_SECRET (or APPWRITE_API_KEY) for upload binding signatures."
    );
  }
  return secret;
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function signPayload(payloadBase64Url: string): string {
  return createHmac("sha256", getUploadSigningSecret())
    .update(payloadBase64Url)
    .digest("base64url");
}

export function signUploadBinding(input: UploadBindingSignInput): string {
  const payload = {
    u: input.userId,
    t: input.targetType,
    i: input.targetId,
    ...(input.fileId ? { f: input.fileId } : {}),
    exp: Date.now() + UPLOAD_BINDING_TTL_MS,
  };
  const payloadBase64Url = base64UrlEncode(JSON.stringify(payload));
  return `${payloadBase64Url}.${signPayload(payloadBase64Url)}`;
}

export function verifyUploadBinding(
  token: string,
  expected: UploadBindingVerifyInput
): boolean {
  try {
    const [payloadBase64Url, signature, ...rest] = token.split(".");
    if (!payloadBase64Url || !signature || rest.length > 0) {
      return false;
    }

    const expectedSignature = signPayload(payloadBase64Url);
    const provided = Buffer.from(signature, "utf8");
    const computed = Buffer.from(expectedSignature, "utf8");
    if (
      provided.length !== computed.length ||
      !timingSafeEqual(provided, computed)
    ) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(payloadBase64Url, "base64url").toString("utf8")
    ) as {
      u?: unknown;
      t?: unknown;
      i?: unknown;
      f?: unknown;
      exp?: unknown;
    };

    if (typeof payload.exp !== "number" || payload.exp <= Date.now()) {
      return false;
    }
    if (payload.u !== expected.userId) return false;
    if (payload.t !== expected.targetType) return false;
    if (payload.i !== expected.targetId) return false;
    if (expected.fileId !== undefined && payload.f !== expected.fileId) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}
