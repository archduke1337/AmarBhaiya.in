import { ID } from "node-appwrite";
import { NextResponse } from "next/server";

import { setSessionCookie } from "@amarbhaiya/server/appwrite/session-cookie";
import {
  createAdminClient,
  createPublicClient,
} from "@amarbhaiya/server/appwrite/server";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { validateOrigin } from "@amarbhaiya/server/csrf";
import { registerSchema } from "@amarbhaiya/server/validators/auth";
import { isSuspended } from "@amarbhaiya/server/appwrite/auth-utils";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const originCheck = validateOrigin(request);
  if (originCheck) return originCheck;

  const rlKey = `auth:register:${getRateLimitKey(request)}`;
  const rateLimit = await checkRateLimit(rlKey, 3);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many registration attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = registerSchema.safeParse(json);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 }
    );
  }

  try {
    const { account: publicAccount } = await createPublicClient();

    await publicAccount.create({
      userId: ID.unique(),
      email: parsed.data.email,
      password: parsed.data.password,
      name: parsed.data.name,
    });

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
      throw new Error("Account suspended after registration.");
    }

    const response = NextResponse.json({ success: true });
    setSessionCookie(request, response, session.secret, session.expire);
    return response;
  } catch (error) {
    // Do not leak whether an email is already registered. Any failure —
    // duplicate account, invalid input, or service error — returns the same
    // generic message so the endpoint cannot be used for email enumeration.
    const message =
      error instanceof Error ? error.message : "Registration failed.";

    if (message.toLowerCase().includes("already exists")) {
      return NextResponse.json(
        { error: "Registration failed. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { error: "Registration failed. Please try again." },
      { status: 500 }
    );
  }
}
