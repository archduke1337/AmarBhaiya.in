# Master Tracker — Production Remediation (14 Dec 2026 audit baseline)

Branch: `fix/production-remediation-2026-12-14` · Baseline commit: `3d63705` · Rule: har finding pehle current code se verify, phir fix, phir test, phir gate (typecheck+lint+build+audit).

## Close-out evidence (2026-12-14, actual)
- "Implementing" wale saare items code me done hain (4 workers + lead integration fixes). Gates: typecheck ✅ lint ✅ build ✅ vitest **23/23** ✅ npm audit **0 vulns** ✅. Detail INTEGRATION-AUDIT.md + TEST-COVERAGE.md me.
- **Deferred (resolved mark NAHI kiye):** DB-03 (dashboard query rework), PERF-03 (client JS lazy islands), ADM-12 (admin controls program). LMS-10 partial, LMS-11 partial (paid publish blocked, commerce future).
- Playwright E2E + live schema apply + live permission verification: credentials/approval pending — PRODUCTION-CHECKLIST.md dekho.

| ID | Sev | Pri | Verified | Fix status | Tests |
|---|---|---|---|---|---|
| PAY-01 | High | P0 | Confirmed (verify/route.ts:62-70) | Implementing — Phase 0 | Planned |
| LMS-01 | High | P0 | Confirmed (progress.ts:84-86) | Implementing — Phase 0 | Planned |
| ADM-01 | High | P0 | Confirmed (notifications.ts:120-132) | Implementing — Phase 0 | Planned |
| AUTH-01 | High | P1 | Confirmed | Implementing | Planned |
| AUTH-02 | Med | P1 | Confirmed | Implementing | Planned |
| AUTH-03 | Med | P1 | Confirmed | Implementing | Planned |
| AUTH-04 | Med | P1 | Confirmed (server.ts:1) | Implementing | Build |
| AUTH-05 | Med | P2 | Confirmed | Implementing | Planned |
| AUTH-06 | Low | P2 | Confirmed | Implementing | Planned |
| AUTH-07 | Med | P2 | Confirmed | Implementing | Planned |
| AUTH-08 | Info | P3 | Implemented | Verify env (checklist) | n/a |
| PAY-02 | Med | P1 | Confirmed | Implementing | Planned |
| PAY-03 | Med | P1 | Confirmed | Implementing (recovery path) | Planned |
| PAY-04 | Med | P1 | Confirmed | Implementing | Planned |
| PAY-05 | Med | P1 | Confirmed | Implementing | Planned |
| PAY-06 | Med | P1 | Confirmed | Implementing | Planned |
| LMS-02 | High | P1 | Confirmed | Implementing | Planned |
| LMS-03 | High | P1 | Confirmed | Implementing | Planned |
| LMS-04 | High | P1 | Confirmed | Implementing | Planned |
| LMS-05 | High | P1 | Confirmed | Implementing | Planned |
| LMS-06 | High | P1 | Confirmed | Implementing | Planned |
| LMS-07 | Med | P1 | Confirmed | Implementing | Planned |
| LMS-08 | Med | P2 | Confirmed | Implementing (via LMS-01) | Planned |
| LMS-09 | Med | P2 | Confirmed | Implementing (409) | Planned |
| LMS-10 | Med | P2 | Confirmed | Partial (limits) | Planned |
| LMS-11 | Med | P2 | Confirmed | Implementing (block paid publish) | Planned |
| LMS-12 | Med | P2 | Confirmed | Implementing (billing page) | E2E smoke |
| ADM-02 | Med | P1 | Confirmed | Implementing | Planned |
| ADM-03 | Med | P1 | Confirmed | Implementing | Planned |
| ADM-04 | Med | P1 | Confirmed | Implementing | Planned |
| ADM-05 | Med | P1 | Confirmed | Implementing | Manual |
| ADM-06 | Med | P1 | Confirmed | Implementing (binding token) | Planned |
| ADM-07 | Med | P2 | Confirmed | Implementing | Planned |
| ADM-08 | Med | P2 | Confirmed | Implementing | Planned |
| ADM-09 | Low | P2 | Confirmed | Implementing | Planned |
| ADM-10 | Low | P2 | Confirmed | Sweep script (dry-run) | Script |
| ADM-11 | Low | P3 | Confirmed | Implementing | Planned |
| ADM-12 | Med | P2 | Confirmed (absence) | Deferred — Phase 5 program | n/a |
| DB-01 | Med | P1 | Confirmed | Implementing (schema columns) | Setup dry check |
| DB-02 | Med | P2 | Confirmed | Partial (types align) | Typecheck |
| DB-03 | Med | P1 | Confirmed | Deferred (query rework) | n/a |
| DB-04 | Med | P1 | Confirmed | Implementing (logging) | Planned |
| DB-05 | Low | P2 | Confirmed | Implementing (setup indexes) | Setup dry check |
| DB-06 | Low | P3 | Confirmed | Implementing (dead delete) | Build |
| PERF-01 | High | P1 | Confirmed | Implementing | Build route table |
| PERF-02 | Med | P1 | Confirmed | Implementing | Build |
| PERF-03 | Med | P2 | Confirmed | Deferred (lazy islands) | Analyze |
| UX-01 | High | P1 | Confirmed | Implementing | Manual |
| UX-02 | High | P1 | Confirmed | Implementing | Manual |
| UX-03 | Med | P2 | Confirmed | Implementing | Manual |
| UX-04 | Med | P2 | Confirmed | Implementing (batch) | Manual |
| SEO-01 | High | P1 | Confirmed | Implementing | Build sitemap |
| SEO-02 | Med | P2 | Confirmed | Implementing (partial) | Build |
| INF-01 | High | P1 | Confirmed (absence) | Implementing (CI+vercel.json) | CI yaml |
| INF-02 | Med | P1 | Confirmed (npm audit) | Implementing (audit fix) | npm audit |
| INF-03 | Low | P3 | Confirmed | Historical note in DECISION-LOG | n/a |
| PROD-01 | Med | P2 | Confirmed | Implementing (real prices) | Build |
