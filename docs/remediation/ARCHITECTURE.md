# Architecture (post-remediation target)

Unchanged stack: Next.js 16 App Router single app, Appwrite TablesDB (30 tables), Razorpay, Stream, Upstash. Koi framework migration/microservice nahi.

Key structural changes in this program:
- **Entitlement:** `server/appwrite/access.ts` me single `resolveEntitlement` — playback, completion, learn page teeno isi se. Subscription courses ke liye active subscription (ya legacy paid enrollment) required.
- **Payments:** verify → provider fetch (captured/amount/currency) → reconcile with mismatch guard; webhook events logged on ignored transitions; failed-payment recovery sirf provider-captured proof ke saath.
- **Auth:** `server.ts` se `"use server"` hata — factories server-only module boundaries me; suspension helper har auth entry pe (pages, actions, API, proxy).
- **Uploads:** token issue pe HMAC-bound binding token (user+target+expiry), finalize pe verify.
- **Public rendering:** `(site)` layout se session read hata — public pages static/ISR, navbar client auth probe.

Remaining known structural debt: dashboard fetch-all queries (DB-03), decorative AnyRow types (DB-02 partial), duplicate pagination helpers (consolidation deferred), client JS weight (PERF-03).
