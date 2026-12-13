# Production Checklist (launch se pehle sab tick hona chahiye)

## Code & gates
- [x] typecheck ✅ / lint ✅ / build ✅ latest run pe (2026-12-14)
- [x] npm audit prod vulns fixed — **0 vulnerabilities** (audit fix + lockfile)
- [x] Vitest unit suite green (23/23); **Playwright smoke pending — disposable Appwrite credentials chahiye (approval item)**
- [x] CI workflow file repo me hai (`.github/workflows/ci.yml`: typecheck+lint+build+unit+audit) — GitHub pe first run push ke baad verify hoga

## Infra & config
- [ ] Vercel env vars verify (Appwrite, Razorpay keys, webhook secret, Upstash, Stream, SESSION_COOKIE_BASE_DOMAIN)
- [ ] Live Appwrite bucket perms verify: course_videos/course_resources/resource_files NON-public; quiz_questions student read denied
- [ ] `npm run setup:appwrite` staging pe dry-run + counts verify; live apply approval ke baad
- [ ] AUTH-07 backfill: courses.isPublished missing rows explicit set
- [ ] Razorpay dashboard: webhook URL + secret verify, test-mode end-to-end payment
- [ ] Upstash configured (warna AUTH-03 production warning + fail-closed keys kaam karege lekin limits local honge)
- [ ] Subdomain DNS (app/admin/instructor/moderator/community) + cookie domain check
- [ ] Backup snapshot + restore drill; Vercel rollback tested

## Business/legal
- [ ] Pricing page real amounts stakeholder-approved (PROD-01)
- [ ] Refund policy vs PAY-05 flow counsel-checked
- [ ] Minors/DPDP decisions (21) — consent, erasure, grievance tested
- [ ] Certificate claim wording (honor-system vs verified — LMS-02 decision)

## Ops
- [ ] Audit log spot-check: role change, refund, publish, coupon — sab dikhein
- [ ] PAY-03 ignored-webhook logs alerting pe
- [ ] Soft-launch monitoring: payment→enrollment reconciliation daily check pehle 2 hafte
