# Decision Log

- **2026-12-14 — Branch:** Kaam `fix/production-remediation-2026-12-14` branch pe hoga, master pe direct push nahi.
- **DB-01 columns:** Phantom columns (`payments.refundId/refundAmount`, `subscriptions.planName`) ko schema me **add** karna (setup script + types), kyunki refund operations ke liye useful hain aur code pehle se likhta hai. Live DB pe apply karne se pehle explicit approval + dry-run check zaroori.
- **AUTH-07 publish predicate:** Fail-closed (`isPublished !== true` = unpublished). Legacy rows jinke paas flag missing hai wo temporarily unpublished ho jayenge — data backfill ops task hai (console/setup se), code change ke saath note kiya gaya.
- **PAY-06:** Subscription courses ke liye enrollment alone entitlement nahi degi; active subscription ya legacy paid enrollment chahiye hoga.
- **LMS-02 completion evidence:** Auto/API completion ko ≥95% reported progress chahiye; manual button explicit action hai isliye allowed (stakeholder honor-system decision pending — manual path documented).
- **LMS-11 paid notes:** Commerce flow launch tak paid standalone publishing block hai (force-free nahi, error dega) taaki dead-end paid items na banein.
- **INF-03:** Prior audit (`docs/CODEBASE-AUDIT-REPORT.md`) ko historical maana jayega; is remediation tracker se supersede hota hai.
- **Tests:** Vitest unit harness critical logic ke liye; Playwright E2E disposable Appwrite project ke bina runtime-verify claim nahi hoga.
- **2026-12-14 — HeroUI v3 + ui-craft MCPs:** `@heroui/react`/`@heroui/styles` 3.2.9 installed. ui-craft MCP se `route_task` (tokens-first) + `score_ui` adopt kiya gaya; HeroUI tokens project token spine se override hote hain (saffron accent, cream/OLED, radius). Bounded adoption: `components/heroui/hero-ui.tsx` adapters → StatCard Card, courses ProgressBar, auth HeroButtons. Scores: hero-ui adapter 100/A, stat-card 92/A (motion-safe polish applied). Decision recorded `.ui-craft/decisions.md`.
- **Integration fixes (lead):** ADM-01 notification callers (quiz/submissions) tablesDB overload pe migrate; ADM-02 lesson scan pagination; duplicate role-audit row removed; quiz tokens `server/quiz-token.ts` me move (Turbopack async server-actions rule); PAY-06 legacy subscription+paymentId enrollments qualifying (lockout safety).
