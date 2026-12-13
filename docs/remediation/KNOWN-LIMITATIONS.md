# Known Limitations (post-remediation bachi hui cheezein) — UPDATED round 2

- **Live systems unverified:** Appwrite/Razorpay/Stream/Upstash live calls test nahi hue (credentials/staging pending). Build green ≠ runtime correct.
- **DB-03 DONE (round 2):** limit-1 totals, batched users.list, parallel waterfall. Revenue sum still paginated fetch (TablesDB has no SUM).
- **DB-02 partial:** Types align hue hain phantom columns ke liye; poora generated-types migration nahi hua, AnyRow hybrids baki hain.
- **PERF-03 DONE:** decorative islands dynamic code-split (SSR retained). RevealWrapper intentionally static (above-fold).
- **PAY-03 DONE:** webhook_events table (repo schema; live apply pending) + reconcile sweep action.
- **ADM-12 core DONE:** block/unblock, force-logout, coupon edit, role notifications, partial refunds. Baaki (payouts, plan CRUD, delete user) future program.
- **LMS-10 DONE:** pagination, own edit/delete, reply notifications, comment limits.
- **LMS-11 DONE:** real paid-notes purchase flow (resource_purchases table; live apply pending). Coupons v1 me unsupported (400 documented).
- **Certificates PDF DONE:** dependency-free generator + public download route; non-Latin1 names render '?' in PDF only; pre-existing certs web-only (no backfill).
- **Minors/DPDP (21):** Product/legal decisions pending.
- **CSP DONE + runtime-verified header:** exactly one CSP header, nonce+strict-dynamic (curl verified locally 2026-12-14). Browser script execution (Razorpay checkout/analytics under strict-dynamic) staging browser test pending.
- **Proxy during Appwrite outage:** fail-closed lockout intentional rehta hai.
