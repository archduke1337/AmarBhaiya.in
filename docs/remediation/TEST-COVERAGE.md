# Test Coverage — ACTUAL RESULTS (2026-12-14)

## Executed gates
| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ exit 0 |
| Lint | `npm run lint` | ✅ exit 0 |
| Build | `npm run build` | ✅ exit 0 — static routes evidence: /legal /pricing /privacy /parents /terms /refund-policy /support ab `○` (PERF-01) |
| Unit tests | `npm test --workspace=@amarbhaiya/web` (Vitest 5.1.2) | ✅ **29/29 passed** (4 files incl. certificate-pdf 6 tests) |
| CSP runtime check | `next start` + `curl -I /legal` (local prod server) | ✅ exactly **one** CSP header; `script-src 'self' 'nonce-<uuid>' 'strict-dynamic' …`, no unsafe-inline in scripts |
| Dependency audit | `npm audit --omit=dev` | ✅ **0 vulnerabilities** (baseline: 8 prod, 32 full) |
| Setup script syntax | `node --check setup-appwrite.mjs / orphan-sweep.mjs` | ✅ both pass |

## Test files (apps/web/src/__tests__/)
1. `entitlement.test.ts` — 9 tests, fake in-memory TablesDB mimicking Appwrite Query semantics (vi.mock server+config). Covers LMS-01 regression (subscriber completes), substitution-courses plain-enrollment denial, legacy paid + legacy subscription-with-paymentId qualification (PAY-06), expired subscription, paid active vs cancelled, free course, preview access-without-completion, AUTH-07 fail-closed unpublished.
2. `payments-transitions.test.ts` — 5 tests on exported `canTransitionPaymentStatus`: normal lifecycle, refunded always terminal, failed→completed blocked without recovery flag + allowed with it, forbidden backwards transitions, same-status idempotent replays (duplicate webhooks).
3. `security-primitives.test.ts` — 9 tests: ADM-06 upload binding (valid, foreign-target, wrong-user, tampered, forged-expired), ADM-03 duration parsing (valid + permanent cases), ADM-01 internal-only notification URLs (external/protocol-relative/backslash rejected), AUTH-03 rate limiter (Redis fetch mocked failing → auth/verify keys fail-closed, normal key allowed), LMS-07 quiz token (valid, wrong-user, tampered signature rejected).

## NOT executed (honest limitations)
- **Playwright E2E:** disposable Appwrite project + Razorpay test keys available nahi — harness likha jaana baaki hai credentials milne pe. Koi bhi live-integration (Appwrite CRUD, Razorpay checkout/webhook, Stream token, Upstash) runtime-verified claim nahi hai.
- Load/browser/Lighthouse passes nahi hue.
- CI workflow file repo me hai lekin GitHub pe pehli run abhi nahi hua (branch push hone pe hoga).
