import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Site proxy (amarbhaiya.in / www.amarbhaiya.in).
 *
 * This app serves ONLY public marketing/catalogue pages. Auth and the
 * dashboards live in apps/app on app.amarbhaiya.in, so there is no session
 * validation, CSRF gate, or subdomain rewriting here — only the
 * per-request CSP nonce for document responses ('strict-dynamic' instead
 * of 'unsafe-inline' in script-src).
 *
 * Keep the directives in sync with apps/app/src/proxy.ts and this app's
 * next.config.ts fallback CSP.
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isDocumentRequest =
    !pathname.startsWith("/api") && !pathname.startsWith("/_next");
  if (!isDocumentRequest) {
    return NextResponse.next();
  }

  const nonce = crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(
    "Content-Security-Policy",
    [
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
  );
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/).*)"],
};
