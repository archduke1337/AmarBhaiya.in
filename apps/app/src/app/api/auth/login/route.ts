import { NextResponse } from "next/server";

import { setSessionCookie } from "@amarbhaiya/server/appwrite/session-cookie";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { validateOrigin } from "@amarbhaiya/server/csrf";
import { loginSchema } from "@amarbhaiya/server/validators/auth";
import { isSuspended } from "@amarbhaiya/server/appwrite/auth-utils";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const originCheck = validateOrigin(request);
  if (originCheck) return originCheck;

  const rlKey = `auth:login:${getRateLimitKey(request)}`;
  const rateLimit = await checkRateLimit(rlKey, 5);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many login attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(json);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 }
    );
  }

  try {
    const { account, users } = await createAdminClient();
    const session = await account.createEmailPasswordSession({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (!session.secret) {
      throw new Error("Missing Appwrite session secret.");
    }

    // Suspended accounts never keep a live session (AUTH-01).
    const accountUser = await users.get({ userId: session.userId }).catch(() => null);
    if (accountUser && isSuspended(accountUser)) {
      await users
        .deleteSession({ userId: session.userId, sessionId: session.$id })
        .catch(() => null);
      return NextResponse.json(
        { error: "This account has been suspended. Please contact support." },
        { status: 403 }
      );
    }

    const response = NextResponse.json({ success: true });
    setSessionCookie(request, response, session.secret, session.expire);
    return response;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Login failed. Please try again.";
    console.error("[Login] failure:", message, error instanceof Error ? error.stack : error);

    if (message.toLowerCase().includes("invalid credentials")) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    return NextResponse.json(
      { error: "Login failed. Please try again." },
      { status: 500 }
    );
  }
}
