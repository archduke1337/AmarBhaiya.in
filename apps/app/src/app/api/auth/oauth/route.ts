import { NextRequest, NextResponse } from "next/server";

import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { setSessionCookie } from "@amarbhaiya/server/appwrite/session-cookie";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { isSuspended } from "@amarbhaiya/server/appwrite/auth-utils";

export const runtime = "nodejs";

function sanitizeRedirectPath(redirect: string | null): string {
  if (!redirect || !redirect.startsWith("/") || redirect.startsWith("//") || redirect.includes("\\")) {
    return "/app/dashboard";
  }
  return redirect;
}

function createLoginRedirect(request: NextRequest, errorCode: string): NextResponse {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", errorCode);
  const response = NextResponse.redirect(url);
  clearOAuthStateCookie(response);
  return response;
}

// Clear with the same path/attributes the cookie was set with (AUTH-06) so
// browsers actually drop it instead of leaving a stale state cookie behind.
function clearOAuthStateCookie(response: NextResponse): void {
  response.cookies.set("oauth_state", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });
}

export async function GET(request: NextRequest) {
  const rateLimit = await checkRateLimit(
    `auth:oauth-callback:${getRateLimitKey(request)}`,
    20
  );
  if (!rateLimit.allowed) {
    return createLoginRedirect(request, "too_many_requests");
  }

  const userId = request.nextUrl.searchParams.get("userId");
  const secret = request.nextUrl.searchParams.get("secret");
  // Verify OAuth state (CSRF protection) — must be present and match
  const state = request.nextUrl.searchParams.get("state");
  const cookieState = request.cookies.get("oauth_state")?.value;
  if (!state || !cookieState || state !== cookieState) {
    return createLoginRedirect(request, "oauth_state_mismatch");
  }
  const redirectPath = sanitizeRedirectPath(
    request.nextUrl.searchParams.get("redirect")
  );

  if (!userId || !secret) {
    return createLoginRedirect(request, "oauth_callback_invalid");
  }

  try {
    const { account, users } = await createAdminClient();
    const session = await account.createSession({ userId, secret });

    if (!session.secret) {
      return createLoginRedirect(request, "oauth_callback_failed");
    }

    // Suspended accounts never keep a live session (AUTH-01).
    const accountUser = await users.get({ userId: session.userId }).catch(() => null);
    if (accountUser && isSuspended(accountUser)) {
      await users
        .deleteSession({ userId: session.userId, sessionId: session.$id })
        .catch(() => null);
      return createLoginRedirect(request, "account_suspended");
    }

    const response = NextResponse.redirect(
      new URL(redirectPath, request.url)
    );

    setSessionCookie(request, response, session.secret, session.expire);
    clearOAuthStateCookie(response);

    return response;
  } catch {
    return createLoginRedirect(request, "oauth_callback_failed");
  }
}
