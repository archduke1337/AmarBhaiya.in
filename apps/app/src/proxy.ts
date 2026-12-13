import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ALLOWED_ORIGINS } from "@amarbhaiya/server/lib/utils/allowed-origins";

// Routes that require authentication
const PROTECTED_PREFIXES = ["/app", "/instructor", "/moderator", "/admin"];

// Routes that should redirect logged-in users away
const AUTH_ROUTES = ["/login", "/register", "/forgot-password"];

// Subdomain hostnames — single-domain still works, these are optional
const COMMUNITY_HOST = "community.amarbhaiya.in";
const APP_HOST = "app.amarbhaiya.in";
const ADMIN_HOST = "admin.amarbhaiya.in";
const INSTRUCTOR_HOST = "instructor.amarbhaiya.in";
const MODERATOR_HOST = "moderator.amarbhaiya.in";

// ── Session Validation Cache ─────────────────────────────────────────────────
// This is an in-process Map — it resets on cold starts / serverless spin-ups.
// That is intentional: a cold start always validates freshly against Appwrite.
// On warm instances the cache prevents a network round-trip on every request.
// TTL is deliberately short (15 s) to keep the stale-auth window minimal.
const SESSION_VALIDATION_CACHE_TTL_MS = 15 * 1000;
const SESSION_CACHE_MAX_ENTRIES = 500;

type SessionCacheEntry = { valid: boolean; expiresAt: number };
const sessionValidationCache = new Map<string, SessionCacheEntry>();

/** Evict all expired entries and trim the Map to MAX size (LRU-lite eviction). */
function pruneSessionCache(): void {
  const now = Date.now();
  for (const [key, entry] of sessionValidationCache) {
    if (entry.expiresAt <= now) {
      sessionValidationCache.delete(key);
    }
  }
  // If still over limit, delete oldest inserted entries
  if (sessionValidationCache.size > SESSION_CACHE_MAX_ENTRIES) {
    const overflow = sessionValidationCache.size - SESSION_CACHE_MAX_ENTRIES;
    let deleted = 0;
    for (const key of sessionValidationCache.keys()) {
      if (deleted >= overflow) break;
      sessionValidationCache.delete(key);
      deleted++;
    }
  }
}

function getAppwriteSessionValidationConfig(): {
  endpoint: string;
  projectId: string;
} | null {
  const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT?.trim();
  const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID?.trim();

  if (!endpoint || !projectId) {
    return null;
  }

  return {
    endpoint: endpoint.replace(/\/$/, ""),
    projectId,
  };
}

async function validateAppwriteSessionSecret(sessionSecret: string): Promise<boolean> {
  const config = getAppwriteSessionValidationConfig();
  if (!config) {
    return false;
  }

  const cacheKey = `${config.projectId}:${sessionSecret}`;
  const cached = sessionValidationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.valid;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const response = await fetch(`${config.endpoint}/account`, {
      method: "GET",
      headers: {
        "X-Appwrite-Project": config.projectId,
        "X-Appwrite-Session": sessionSecret,
      },
      cache: "no-store",
      signal: controller.signal,
    });

    // Suspended accounts (status === false, AUTH-01) are invalid even
    // though Appwrite still returns 200 for the session.
    let valid = response.ok;
    if (response.ok) {
      const body = (await response.json().catch(() => null)) as {
        status?: unknown;
      } | null;
      if (body?.status === false) {
        valid = false;
      }
    }
    pruneSessionCache();
    sessionValidationCache.set(cacheKey, {
      valid,
      expiresAt: Date.now() + SESSION_VALIDATION_CACHE_TTL_MS,
    });

    return valid;
  } catch {
    // Cache the failure for a shorter window so transient network blips
    // don't lock users out for 15 s
    sessionValidationCache.set(cacheKey, {
      valid: false,
      expiresAt: Date.now() + 3000,
    });

    return false;
  } finally {
    clearTimeout(timeout);
  }
}

const CSRF_ALLOWED_ORIGINS = ALLOWED_ORIGINS;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Server-to-server endpoints authenticated by their own signatures (HMAC
// webhooks, etc.) receive no Origin/Referer header and must bypass the
// browser CSRF origin gate.
const CSRF_BYPASS_PREFIXES = ["/api/payments/razorpay/webhook"];

export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hostname = request.headers.get("host") ?? "";

  // ── CSP nonce (document requests only) ───────────────────────────────────
  // A fresh nonce is minted per request for document (page) responses only.
  // It is forwarded as the `x-nonce` request header — Next reads that header
  // and stamps the nonce on the inline scripts it emits — and the response
  // carries a Content-Security-Policy whose script-src uses the nonce with
  // 'strict-dynamic' instead of the static 'unsafe-inline' (kept only on
  // style-src). Proxy-set response headers override next.config.ts headers
  // for the same key, so this policy wins on pages; the config value remains
  // as the fallback for non-document responses. Directives otherwise mirror
  // next.config.ts exactly — keep the two in sync when either changes.
  // API/webhook and _next requests are not documents: they get no nonce and
  // no document CSP (the Razorpay webhook under /api must stay untouched).
  const isDocumentRequest =
    !pathname.startsWith("/api") && !pathname.startsWith("/_next");
  const nonce = isDocumentRequest ? crypto.randomUUID() : null;
  const requestHeaders = new Headers(request.headers);
  if (nonce) requestHeaders.set("x-nonce", nonce);
  const contentSecurityPolicy = nonce
    ? [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://vercel.live https://va.vercel-scripts.com https://checkout.razorpay.com`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob: https://*.appwrite.io https://cloud.appwrite.io https://*.vercel.app https://vercel.com",
        "font-src 'self' https://fonts.gstatic.com",
        "connect-src 'self' https://*.appwrite.io https://cloud.appwrite.io https://vitals.vercel-insights.com https://va.vercel-scripts.com https://chat.stream.io https://*.stream.io wss://*.stream.io https://api.razorpay.com https://api.emailjs.com",
        "frame-src 'self' https://checkout.razorpay.com https://js.stripe.com https://www.youtube.com https://player.vimeo.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; ")
    : null;
  const withCsp = (response: NextResponse): NextResponse => {
    if (contentSecurityPolicy) {
      response.headers.set("Content-Security-Policy", contentSecurityPolicy);
    }
    return response;
  };
  // next()/rewrite() must forward the modified request headers (incl. the
  // nonce) so Next renders this request's scripts with it; for non-document
  // requests the cloned headers are unchanged and withCsp is a no-op.
  const nextWithNonce = (): NextResponse =>
    withCsp(NextResponse.next({ request: { headers: requestHeaders } }));
  const rewriteWithNonce = (url: URL): NextResponse =>
    withCsp(NextResponse.rewrite(url, { request: { headers: requestHeaders } }));

  // ── CSRF origin validation for state-changing requests ─────────────────
  const isServerToServerEndpoint = CSRF_BYPASS_PREFIXES.some((p) =>
    pathname.startsWith(p)
  );
  if (MUTATING_METHODS.has(request.method) && !isServerToServerEndpoint) {
    const origin = request.headers.get("origin");
    const referer = request.headers.get("referer");
    const source = origin ?? referer;

    if (!source) {
      return new NextResponse(null, { status: 403 });
    }

    try {
      const sourceUrl = new URL(source);
      const isAllowed = CSRF_ALLOWED_ORIGINS.some((allowed) => {
        if (!allowed) return false;
        try {
          const allowedUrl = new URL(allowed);
          return sourceUrl.origin === allowedUrl.origin;
        } catch {
          return false;
        }
      });

      if (!isAllowed) {
        return new NextResponse(null, { status: 403 });
      }
    } catch {
      return new NextResponse(null, { status: 400 });
    }
  }

  // Build the cookie name dynamically
  const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID || "";
  const sessionCookieName = `a_session_${projectId}`;
  const session = request.cookies.get(sessionCookieName);
  const sessionSecret = session?.value ?? "";
  const hasSessionSecret = sessionSecret.length > 0;

  // ── Subdomain routing: app/admin/instructor/moderator/community → prefix rewrite
  // All are optional — single domain amarbhaiya.in works without any subdomain DNS.
  // Detect app/admin/instructor/moderator via exact host or prefix (covers preview deployments community-xxx.vercel.app etc. not needed).
  const subdomainPrefix = (() => {
    if (hostname === APP_HOST || hostname.startsWith("app.")) return "/app";
    if (hostname === ADMIN_HOST || hostname.startsWith("admin.")) return "/admin";
    if (hostname === INSTRUCTOR_HOST || hostname.startsWith("instructor.")) return "/instructor";
    if (hostname === MODERATOR_HOST || hostname.startsWith("moderator.")) return "/moderator";
    return null;
  })();

  if (subdomainPrefix) {
    // Let static assets and APIs pass through without rewrite
    if (
      pathname.startsWith("/_next") ||
      pathname.startsWith("/api") ||
      pathname.includes(".")
    ) {
      return nextWithNonce();
    }

    // Auth routes on subdomains: allow /login etc. without prefix, but redirect logged-in users
    const isSubAuthRoute = AUTH_ROUTES.some((r) => pathname === r);
    if (isSubAuthRoute) {
      if (hasSessionSecret) {
        const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
        if (isValidSession) {
          const redirectTarget = request.nextUrl.searchParams.get("redirect");
          if (
            typeof redirectTarget === "string" &&
            redirectTarget.startsWith("/") &&
            !redirectTarget.startsWith("//") &&
            !redirectTarget.includes("\\")
          ) {
            return withCsp(NextResponse.redirect(new URL(redirectTarget, request.url)));
          }
          const fallback = subdomainPrefix === "/app" ? "/app/dashboard" : subdomainPrefix;
          return withCsp(NextResponse.redirect(new URL(fallback, request.url)));
        }
      }
      return nextWithNonce();
    }

    // Require auth for protected subdomains (app/admin/etc. are all protected)
    if (!hasSessionSecret) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", `${pathname}${search}`);
      return withCsp(NextResponse.redirect(loginUrl));
    }
    {
      const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
      if (!isValidSession) {
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("redirect", `${pathname}${search}`);
        const response = withCsp(NextResponse.redirect(loginUrl));
        response.cookies.delete(sessionCookieName);
        return response;
      }
    }

    // Rewrite: app.amarbhaiya.in/ → /app, /courses → /app/courses, etc.
    // Root "/" maps to the subdomain's dashboard/index
    if (pathname === "/") {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = subdomainPrefix === "/app" ? "/app/dashboard" : subdomainPrefix;
      return rewriteWithNonce(rewriteUrl);
    }

    // If path already starts with the prefix, don't double-prefix
    if (pathname.startsWith(subdomainPrefix + "/") || pathname === subdomainPrefix) {
      return nextWithNonce();
    }

    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `${subdomainPrefix}${pathname}`;
    return rewriteWithNonce(rewriteUrl);
  }

  // ── Community subdomain → rewrite to /app/community ─────────────────
  if (hostname === COMMUNITY_HOST || hostname.startsWith("community.")) {
    // Let static assets pass through
    if (
      pathname.startsWith("/_next") ||
      pathname.startsWith("/api") ||
      pathname.includes(".")
    ) {
      return nextWithNonce();
    }

    const isCommunityAuthRoute = AUTH_ROUTES.some((r) => pathname === r);
    if (isCommunityAuthRoute) {
      if (hasSessionSecret) {
        const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
        if (!isValidSession) {
          return nextWithNonce();
        }

        const redirectTarget = request.nextUrl.searchParams.get("redirect");
        if (
          typeof redirectTarget === "string" &&
          redirectTarget.startsWith("/") &&
          !redirectTarget.startsWith("//") &&
          !redirectTarget.includes("\\")
        ) {
          return withCsp(NextResponse.redirect(new URL(redirectTarget, request.url)));
        }

        return withCsp(NextResponse.redirect(new URL("/", request.url)));
      }

      return nextWithNonce();
    }

    // Check auth — community requires login (validate session, not just cookie presence)
    if (!hasSessionSecret) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", `${pathname}${search}`);
      return withCsp(NextResponse.redirect(loginUrl));
    }
    {
      const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
      if (!isValidSession) {
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("redirect", `${pathname}${search}`);
        const response = withCsp(NextResponse.redirect(loginUrl));
        response.cookies.delete(sessionCookieName);
        return response;
      }
    }

    // Rewrite root → /app/community
    if (pathname === "/") {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = "/app/community";
      return rewriteWithNonce(rewriteUrl);
    }

    // Rewrite /anything → /app/community/anything
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = `/app/community${pathname}`;
    return rewriteWithNonce(rewriteUrl);
  }

  // ── Protected routes → validate session, not just cookie presence ─────
  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  const isAuthRoute = AUTH_ROUTES.some((r) => pathname === r);

  if (isProtected) {
    if (!hasSessionSecret) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", `${pathname}${search}`);
      return withCsp(NextResponse.redirect(loginUrl));
    }

    // Actually validate the session against Appwrite (cached 15s)
    const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
    if (!isValidSession) {
      // Expired/invalid cookie → clear it and redirect to login
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", `${pathname}${search}`);
      const response = withCsp(NextResponse.redirect(loginUrl));
      response.cookies.delete(sessionCookieName);
      return response;
    }
  }

  // ── Auth routes → redirect to dashboard if already logged in ──────────
  if (isAuthRoute && hasSessionSecret) {
    const isValidSession = await validateAppwriteSessionSecret(sessionSecret);
    if (!isValidSession) {
      return nextWithNonce();
    }

    const redirectTarget = request.nextUrl.searchParams.get("redirect");
    if (
      typeof redirectTarget === "string" &&
      redirectTarget.startsWith("/") &&
      !redirectTarget.startsWith("//") &&
      !redirectTarget.includes("\\")
    ) {
      return withCsp(NextResponse.redirect(new URL(redirectTarget, request.url)));
    }

    return withCsp(NextResponse.redirect(new URL("/app/dashboard", request.url)));
  }

  return nextWithNonce();
}

export const config = {
  matcher: [
    // Match all protected and auth routes
    "/app/:path*",
    "/instructor/:path*",
    "/moderator/:path*",
    "/admin/:path*",
    "/login",
    "/register",
    "/forgot-password",
    // Catch-all for subdomain routing
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
