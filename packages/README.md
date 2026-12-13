# Shared Packages

## `@amarbhaiya/ui` — HeroUI design system

HeroUI v3 wrappers + the canonical Amarnath tokens. Consumed by both apps.

- Import components from `@amarbhaiya/ui` (`Button`, `Card`, `Chip`,
  `ProgressBar`, `Input`, `TextArea`, `Badge`, `Skeleton`, overlays, data
  primitives, `toast`/`ToastProvider`, `cn`).
- Import tokens in each app's `globals.css` **after** `@heroui/styles`:
  `@import "@amarbhaiya/ui/tokens.css";` (app-specific styles and the
  Tailwind `@theme inline` mapping stay in each app's globals.css).
- Apps must scan this package for Tailwind classes:
  `@source "../../../../packages/ui/src";` in globals.css.
- `Button` accepts legacy shadcn variant/size names during migration and
  renders a real anchor when `href` is passed (prefer over `asChild`).

## `@amarbhaiya/server` — shared backend layer

Appwrite access layer, payments, certificates, uploads, validators,
rate limiting, and the shared lib/types they depend on. Consumed via
subpath imports (`@amarbhaiya/server/appwrite/auth`,
`@amarbhaiya/server/payments/razorpay`,
`@amarbhaiya/server/certificates/get-by-id`, ...).

Rules:

- No dependency on a specific app: runtime env values are read by the
  consuming app's deployment (config.ts reads `process.env` at call time).
- Files with `"server-only"` semantics must stay server-safe; never import
  this package from a client component except functions explicitly marked
  `"use server"` (e.g. `download-tracking.ts`).
- Server Actions that are app-specific (dashboards, instructor, admin)
  stay in `apps/app/src/server/actions`; commerce actions used by the
  public site (enroll, coupons) currently live in `apps/site` — see
  `docs/restructure/PLAN.md` for the deduplication roadmap.
