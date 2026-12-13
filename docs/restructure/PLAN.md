# Turborepo restructure + HeroUI migration — plan & decisions

Branch: `refactor/turborepo-heroui-split` (from `fix/production-remediation-2026-12-14`).

## Decisions (user-confirmed)

1. **Two apps now, shared packages**: `apps/site` + `apps/app`, with
   `@amarbhaiya/ui` (HeroUI design system) and `@amarbhaiya/server`
   (shared backend layer) in `packages/`.
2. **Only two domains**: `amarbhaiya.in` (site, marketing + public
   catalogue + commerce) and `app.amarbhaiya.in` (app: auth, student,
   instructor, moderator, admin — as paths, no extra subdomains).
3. **HeroUI migration is phased**, surface by surface, gates at each step.
   No big-bang.
4. **Design references**: Unacademy + Physics Wallah **layout patterns
   only** (hero with goal/category entry, real-stats strip, category
   explorer, course cards, how-it-works, pricing teaser). No copied
   copy, assets, logos, or invented numbers — all stats/prices from DB.

## Domain / app map

| Domain | App | Routes |
|---|---|---|
| `amarbhaiya.in`, `www` | `apps/site` | `(site)` 22 pages, sitemap/robots/rss, `api/content`, `api/certificates` (public PDF), `api/standalone-resource`, `api/payments/*` (PW-style buy on site) |
| `app.amarbhaiya.in` | `apps/app` | `(auth)` 5 pages, `(dashboard)` 47 pages (student/instructor/moderator/admin), all remaining APIs |

Notes:

- Commerce (enroll + Razorpay checkout + coupons) stays on the **site**
  app, PW-style: browse → buy on site → learn on app subdomain.
  Session cookie domain `.amarbhaiya.in` makes auth seamless across both.
- Site CTAs point to the app via `NEXT_PUBLIC_DASHBOARD_URL`
  (`apps/site/src/lib/dashboard-url.ts`).
- Site proxy is CSP-nonce-only (no session logic). App proxy keeps the
  full session/CSRF/subdomain logic.
- Post-login return-to-site flow (login on app domain → back to a site
  page with `?redirect=` pointing at the site origin) is **not** wired
  yet — login links currently land on the dashboard. Phase 2 item
  (needs an allow-listed absolute-URL redirect in the app proxy).

## Phase 1 (this branch) — done

- [x] `packages/ui`: HeroUI wrappers (Button/Card/Chip/ProgressBar/
      fields/overlays/data/toast), `cn`, canonical `tokens.css`.
- [x] `packages/server`: appwrite/, payments/, certificates/, uploads/,
      validators/, cache/, stream/, audit/csrf/rate-limiter/quiz-token,
      plus shared lib utils + types. 181 files' imports rewritten.
- [x] `apps/app` (@amarbhaiya/app): auth + dashboards + all learning APIs.
- [x] `apps/site` (@amarbhaiya/site): public site + commerce APIs.
- [x] Old law HeroUI adapter (`components/heroui`) deleted; auth forms,
      StatCard, student courses use `@amarbhaiya/ui`.
- [x] Gates: typecheck (ui/server/app/site), lint (both apps), build
      (both apps), Vitest 29/29 (in apps/app).
- [x] CI test workspace updated to `@amarbhaiya/app`;
      `.env.example` drift fixed (UPLOAD_SIGNING_SECRET,
      QUIZ_TOKEN_SECRET, NEXT_PUBLIC_DASHBOARD_URL).

## Phase 1 compromises / known duplication (fix in Phase 4)

- `enroll.ts`, `coupons.ts` actions exist in **both** apps (site needs
  them for commerce; app needs enroll for admin/learn flows).
- `getCertificateById` and `incrementResourceDownloadAction` logic lives
  in `@amarbhaiya/server` **and** in apps/app actions (copies — make the
  app actions delegate to the package).
- `api/standalone-resource` and `api/certificates` routes exist in both
  apps (logic mostly in the shared package; keep one home later).
- Each app still has its own `src/lib` (remaining utils) and its own
  `globals.css` (copied; tokens duplicated between app CSS and
  `packages/ui/tokens.css` until apps import the package tokens).
- `src/config/dashboard-nav.ts` and `src/components/course/*` in the
  site copy are unused leftovers — delete in cleanup.
- Site `api/payments` copies still `revalidatePath("/app/...")` — no-op
  on the site domain; harmless, clean up with the route dedupe.

## Phase 2 — site redesign (Unacademy/PW patterns, packages/ui)

Hero with goal/category chips + catalogue search → real DB stats strip
(counts from catalogue only) → category explorer (real categories) →
featured course cards (DB price; strike-through only when a real
compare-price exists) → how-it-works (enroll → learn → certificate) →
notes strip → pricing teaser (DB-driven, already) → FAQ → final CTA to
app subdomain. Navbar/footer already point at the dashboard domain.

## Phase 3 — HeroUI surface migration (in order)

1. Shared primitives: replace `components/ui/button` (58 importers) with
   `@amarbhaiya/ui` `Button` file-by-file (href instead of asChild where
   possible); then input/textarea/checkbox/tabs/accordion/avatar/badge.
2. Student app surfaces (courses, learn, assignments, quizzes, notes,
   community, notifications, billing).
3. Instructor surfaces (curriculum builder last among forms).
4. Admin surfaces (tables + modals last — highest regression risk;
   payments manager especially).
5. Toasts: sonner → HeroUI `toast` + `ToastProvider`.
6. Remove `radix-ui`, `@radix-ui/react-slot`, `sonner`, `motion`
   (smoothui), `tw-animate-css` if unused after migration.

ui-craft findings to burn down during this phase (measured 2026-12-14):
258 anti-slop findings src-wide — `transition-all` ×57,
`no-focus-visible` ×19 (components), destructive-no-confirm (real ones:
curriculum module delete, resource delete), modal-without-dialog ×4.
Home page scored 72/C — redesign in Phase 2 must fix its criticals.

## Phase 4 — dedupe + ops

- Actions/routes duplication listed above → single homes in
  `@amarbhaiya/server` (server actions are allowed in the package) or
  apps/app only.
- Apps import `@amarbhaiya/ui/tokens.css`; delete token block from both
  globals.css; split remaining app-specific CSS per app.
- Move remaining shared `src/lib` utils into a package (or into
  `@amarbhaiya/server/lib` where server-safe).
- **Vercel**: two projects — site (root `apps/site`), app (root
  `apps/app`). Env per project:
  site: `NEXT_PUBLIC_APP_URL=https://amarbhaiya.in`,
  `NEXT_PUBLIC_DASHBOARD_URL=https://app.amarbhaiya.in`;
  app: `NEXT_PUBLIC_APP_URL=https://app.amarbhaiya.in`.
  Both: Appwrite/Stream/Razorpay/Upstash secrets (incl.
  `RAZORPAY_WEBHOOK_SECRET`, `UPLOAD_SIGNING_SECRET`,
  `QUIZ_TOKEN_SECRET`).
- **Appwrite console**: add OAuth redirect URLs for both domains;
  restore the paused project first (see remediation docs) and confirm
  `.env` project identity; add `app.amarbhaiya.in` as a platform domain.
- **Razorpay**: webhook URL → `https://amarbhaiya.in/api/payments/razorpay/webhook`.
- **DNS**: `app` subdomain CNAME to the app Vercel project.

## Verification

Every phase: `npm run typecheck` (turbo, all packages),
`npm run lint`, `npm run build`, `npm test --workspace=@amarbhaiya/app`,
`npm audit --omit=dev`. Runtime/browser verification needs the Appwrite
project restored + Razorpay test keys (still pending from remediation).
