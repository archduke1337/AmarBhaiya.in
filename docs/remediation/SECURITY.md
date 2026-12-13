# Security Remediation Notes

- **ADM-01 fixed:** notification helper system-internal; no-client path admin-only; external URLs rejected for user notifications.
- **AUTH-01:** `status===false` users denied in requireAuth/requireRole/getApiUser*/proxy.
- **AUTH-02:** Server-action login/register rate-limited; register errors generic; raw-xff sites routed via getRateLimitKey.
- **AUTH-03:** Redis fallback logged; auth/payment keys fail-closed on Redis error; production unconfigured warning.
- **AUTH-04:** `server.ts` no longer `"use server"`; `server-only` imports on secret modules.
- **AUTH-05:** getLoggedInUser fail-closed.
- **AUTH-06:** OAuth state random UUID nonce.
- **AUTH-07:** isPublished fail-closed predicate.
- **ADM-06:** Upload binding tokens (HMAC, 30-min expiry, timing-safe).
- **PAY-01:** Provider capture verification before entitlement grant.
- Residual: CSP `unsafe-inline` (nonce migration future), live bucket/table permissions console-verify pending, Appwrite backend suspension semantics for pre-existing sessions (app-level deny now defence-in-depth regardless).
