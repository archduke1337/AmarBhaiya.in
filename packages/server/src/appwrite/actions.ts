"use server";

import { ID } from "node-appwrite";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  createAdminClient,
  createPublicClient,
  createSessionClient,
} from "./server";
import { APPWRITE_CONFIG } from "./config";
import {
  getServerActionExpiredSessionCookieOptions,
  getServerActionSessionCookieOptions,
} from "./session-cookie";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
} from "../validators/auth";
import type { LoginInput, RegisterInput, ForgotPasswordInput } from "../validators/auth";
import { getAppOrigin } from "@amarbhaiya/server/lib/utils/url";
import { checkRateLimit, getRateLimitKeyFromHeaders } from "@amarbhaiya/server/rate-limiter";
import { isSuspended } from "./auth-utils";
import type { ActionResult } from "@amarbhaiya/server/lib/errors/action-result";

function getSessionCookieOptions(expire: string) {
  return getServerActionSessionCookieOptions(expire);
}

// ── Login ───────────────────────────────────────────────────────────────────

export async function loginAction(data: LoginInput): Promise<ActionResult> {
  // Validate
  const parsed = loginSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }

  const loginRateLimit = await checkRateLimit(
    `auth:login:${getRateLimitKeyFromHeaders(await headers())}`,
    5
  );
  if (!loginRateLimit.allowed) {
    return { success: false, error: "Too many login attempts. Please try again later." };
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
      return {
        success: false,
        error: "This account has been suspended. Please contact support.",
      };
    }

    // Set session cookie
    const cookieStore = await cookies();
    cookieStore.set(
      APPWRITE_CONFIG.sessionCookieName,
      session.secret,
      await getSessionCookieOptions(session.expire)
    );

    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Login failed. Please try again.";
    // Appwrite returns specific error messages for invalid credentials
    if (message.includes("Invalid credentials")) {
      return { success: false, error: "Invalid email or password." };
    }
    return { success: false, error: "Login failed. Please try again." };
  }
}

// ── Register ────────────────────────────────────────────────────────────────

export async function registerAction(data: RegisterInput): Promise<ActionResult> {
  const parsed = registerSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }

  const registerRateLimit = await checkRateLimit(
    `auth:register:${getRateLimitKeyFromHeaders(await headers())}`,
    3
  );
  if (!registerRateLimit.allowed) {
    return { success: false, error: "Too many registration attempts. Please try again later." };
  }

  try {
    const { account: publicAccount } = await createPublicClient();

    // Create user account
    await publicAccount.create({
      userId: ID.unique(),
      email: parsed.data.email,
      password: parsed.data.password,
      name: parsed.data.name,
    });

    // Auto-login after registration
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

    const cookieStore = await cookies();
    cookieStore.set(
      APPWRITE_CONFIG.sessionCookieName,
      session.secret,
      await getSessionCookieOptions(session.expire)
    );

    return { success: true };
  } catch (err: unknown) {
    // Generic message for ALL failures (AUTH-02): never reveal whether an
    // email is already registered. The specific reason stays server-side.
    console.error(
      "[Register] failure:",
      err instanceof Error ? err.message : err
    );
    return {
      success: false,
      error: "Unable to create account. Please try again or sign in.",
    };
  }
}

// ── Forgot Password ─────────────────────────────────────────────────────────

export async function forgotPasswordAction(
  data: ForgotPasswordInput
): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }

  const headerStore = await headers();
  const clientKey = getRateLimitKeyFromHeaders(headerStore);
  const rateLimit = await checkRateLimit(`auth:password-recovery:${clientKey}`, 3);
  if (!rateLimit.allowed) {
    return { success: false, error: "Too many requests. Please try again later." };
  }

  try {
    const { account } = await createPublicClient();
    await account.createRecovery({
      email: parsed.data.email,
      url: `${getAppOrigin()}/reset-password`,
    });
    return { success: true };
  } catch {
    // Always return success to prevent email enumeration
    return { success: true };
  }
}

// ── Logout ──────────────────────────────────────────────────────────────────

export async function logoutAction(): Promise<void> {
  try {
    const { account } = await createSessionClient();
    await account.deleteSession({ sessionId: "current" });
  } catch {
    // Session might already be expired — that's fine
  }

  const cookieStore = await cookies();
  cookieStore.set(
    APPWRITE_CONFIG.sessionCookieName,
    "",
    await getServerActionExpiredSessionCookieOptions()
  );
  redirect("/login");
}
