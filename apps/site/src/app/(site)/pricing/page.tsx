import type { Metadata } from "next";
import Link from "next/link";
import { Check, Sparkles } from "lucide-react";
import { Query } from "node-appwrite";

import { RetroPanel } from "@/components/marketing/retro-panel";
import { SectionHeading } from "@/components/marketing/section-heading";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";

export const metadata: Metadata = {
  title: "Pricing — Free Notes, Courses & Premium",
  description:
    "Transparent pricing for amarbhaiya.in: free chapter-wise notes, one-time paid courses, and a premium subscription for everything else.",
  alternates: { canonical: "/pricing" },
};

export const revalidate = 600;

type PricingData = {
  freeCourseCount: number | null;
  paidCourseCount: number | null;
  subscriptionCourseCount: number | null;
  minPaidPriceInr: number | null;
};

function formatInr(value: number): string {
  return `₹${value.toLocaleString("en-IN")}`;
}

/**
 * PROD-01: prices/counts come from the live catalogue — never invented.
 * Any failure (or an empty catalogue) falls back to number-free copy.
 */
async function getPricingData(): Promise<PricingData> {
  const empty: PricingData = {
    freeCourseCount: null,
    paidCourseCount: null,
    subscriptionCourseCount: null,
    minPaidPriceInr: null,
  };
  try {
    const { tablesDB } = await createAdminClient();
    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.courses,
      queries: [Query.equal("isPublished", [true]), Query.limit(1000)],
    });
    const rows = result.rows as Array<Record<string, unknown>>;
    if (rows.length === 0) return empty;

    const freeRows = rows.filter((row) => String(row.accessModel ?? "free") === "free");
    const paidRows = rows.filter(
      (row) => String(row.accessModel ?? "free") === "paid" && Number(row.price ?? 0) > 0
    );
    const subscriptionRows = rows.filter(
      (row) => String(row.accessModel ?? "") === "subscription"
    );
    const paidPrices = paidRows.map((row) => Math.round(Number(row.price ?? 0)));

    return {
      freeCourseCount: freeRows.length,
      paidCourseCount: paidRows.length,
      subscriptionCourseCount: subscriptionRows.length,
      minPaidPriceInr: paidPrices.length > 0 ? Math.min(...paidPrices) : null,
    };
  } catch {
    return empty;
  }
}

export default async function PricingPage() {
  const data = await getPricingData();

  const tiers = [
    {
      name: "Notes",
      tagline: "Free for every student",
      price: "₹0",
      per: "forever",
      cta: { label: "Browse free notes", href: "/notes" },
      features: [
        "Chapter-wise notes for Class 6 to 12",
        "Regularly updated study material",
        "Blog articles and study guides",
        "Public community access",
      ],
    },
    {
      name: "Courses",
      tagline: "Pay once, own it forever",
      price: data.minPaidPriceInr !== null ? `from ${formatInr(data.minPaidPriceInr)}` : "See each course",
      per: data.minPaidPriceInr !== null ? "per paid course" : "one-time, per course",
      cta: { label: "Browse courses", href: "/courses" },
      featured: true,
      features: [
        ...(data.freeCourseCount !== null && data.freeCourseCount > 0
          ? [`${data.freeCourseCount} free ${data.freeCourseCount === 1 ? "course" : "courses"} available now`]
          : []),
        ...(data.paidCourseCount !== null && data.paidCourseCount > 0
          ? [`${data.paidCourseCount} paid ${data.paidCourseCount === 1 ? "course" : "courses"} — exact fee on each course page`]
          : []),
        "Structured video lessons and modules",
        "Assignments with instructor review",
        "Progress tracking and certificates",
        "Course fee shown on each course page",
      ],
    },
    {
      name: "Premium",
      tagline: "Everything on the platform",
      price: "Subscription",
      per: "included courses",
      cta: { label: "Browse subscription courses", href: "/courses" },
      features: [
        ...(data.subscriptionCourseCount !== null && data.subscriptionCourseCount > 0
          ? [`${data.subscriptionCourseCount} subscription ${data.subscriptionCourseCount === 1 ? "course" : "courses"} included`]
          : ["Courses marked as subscription unlock live sessions and full community access"]),
        "All premium courses and live sessions",
        "Full community and moderator support",
        "Early access to new material",
        "Subscription terms shown before you pay — no hidden charges",
      ],
    },
  ];

  return (
    <div className="site-container space-y-12 py-12 sm:py-16 xl:space-y-16 xl:py-20">
      <section className="mx-auto max-w-6xl space-y-6">
        <SectionHeading
          eyebrow="Pricing"
          title="Fair prices, zero surprises"
          description="Notes stay free. Courses are one-time purchases with the fee shown on each course page. Subscription courses are marked as such before you pay. No hidden charges at checkout."
          titleAs="h1"
        />

        <div className="grid gap-4 lg:grid-cols-3">
          {tiers.map((tier) => (
            <RetroPanel
              key={tier.name}
              tone={tier.featured ? "secondary" : "card"}
              className="flex flex-col gap-5 p-6"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <h2 className="font-heading text-[clamp(1.35rem,3vw,2rem)] font-normal tracking-[-0.02em]">
                    {tier.name}
                  </h2>
                  {tier.featured && <Sparkles className="size-4 text-accent" aria-hidden="true" />}
                </div>
                <p className="text-sm font-semibold text-muted-foreground">{tier.tagline}</p>
              </div>

              <p className="flex items-baseline gap-2">
                <span className="font-heading text-4xl font-normal tracking-[-0.02em]">
                  {tier.price}
                </span>
                <span className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  {tier.per}
                </span>
              </p>

              <ul className="space-y-2.5" role="list">
                {tier.features.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2.5 text-sm font-medium leading-6 text-foreground/80"
                  >
                    <Check className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
                    {feature}
                  </li>
                ))}
              </ul>

              <Link
                href={tier.cta.href}
                className={
                  tier.featured
                    ? "mt-auto inline-flex min-h-11 items-center justify-center rounded-[calc(var(--radius)+2px)] bg-accent px-4 text-sm font-bold text-accent-foreground transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-retro-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    : "mt-auto inline-flex min-h-11 items-center justify-center rounded-[calc(var(--radius)+2px)] border border-border bg-background px-4 text-sm font-semibold text-foreground/80 transition-[box-shadow,transform,color] duration-200 hover:-translate-y-0.5 hover:text-foreground hover:shadow-[var(--surface-shadow)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                }
              >
                {tier.cta.label}
              </Link>
            </RetroPanel>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl grid gap-4">
        <RetroPanel tone="muted" className="space-y-3">
          <h2 className="font-heading text-[clamp(1.35rem,3vw,2rem)] font-normal tracking-[-0.02em]">Refunds and billing</h2>
          <p className="text-sm font-medium leading-7 text-foreground/80">
            Paid courses come with a clear refund window, and subscription renewals can be
            cancelled before the next cycle. See the{" "}
            <Link href="/refund-policy" className="font-bold text-accent hover:underline">
              refund policy
            </Link>{" "}
            for details. Questions about a charge?{" "}
            <Link href="/support" className="font-bold text-accent hover:underline">
              Get support
            </Link>
            .
          </p>
        </RetroPanel>
      </section>
    </div>
  );
}
