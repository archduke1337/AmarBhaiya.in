/**
 * Marketing Homepage — amarbhaiya.in
 * ────────────────────────────────────
 * Design: Ethereal Glass + Editorial Luxury hybrid
 * Vibe: Deep OLED dark, warm amber accent, cinematic typography
 * Layout: Asymmetrical bento + editorial split hero
 * Mobile: min-h-dvh, pb-safe, 44px touch targets, iOS Safe Areas
 *
 * UI: shadcn/ui + radix-ui + Tailwind v4
 */

import { dashboardPath } from "@/lib/dashboard-url";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { RevealWrapper } from "@/components/ui/reveal-wrapper";
import { getHomePageContent } from "@amarbhaiya/server/appwrite/marketing-content";
import { AnnouncementBanner } from "@/components/marketing/announcement-banner";
import { SectionHeading } from "@/components/marketing/section-heading";

// Decorative client islands are code-split via next/dynamic. This module is a
// Server Component, so ssr stays on by default: they still server-render (no
// layout shift, CTAs are real links in the initial HTML) while their JS ships
// as separate chunks. RevealWrapper stays a static import — it wraps the
// above-fold hero and every section, so extracting sections around it would
// not be a trivially safe lazy split.
const MagneticCta = dynamic(
  () => import("@/components/marketing/magnetic-cta").then((m) => m.MagneticCta),
  { loading: () => null }
);
const GlowFeatureCards = dynamic(
  () => import("@/components/marketing/glow-features").then((m) => m.GlowFeatureCards),
  {
    loading: () => (
      <div className="grid gap-4 sm:grid-cols-2" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card-bezel">
            <div className="card-bezel-inner h-full min-h-[10.5rem] animate-pulse p-6" />
          </div>
        ))}
      </div>
    ),
  }
);

export const revalidate = 3600;

export const metadata = {
  alternates: { canonical: "/" },
};

const DOMAIN_COLORS = [
  "oklch(0.70 0.14 265)",
  "oklch(0.70 0.14 148)",
  "oklch(0.72 0.17 55)",
  "oklch(0.68 0.14 32)",
  "oklch(0.70 0.13 330)",
  "oklch(0.68 0.14 220)",
] as const;

function formatStatValue(end: number, suffix: string) {
  return `${Math.max(0, Math.round(end)).toLocaleString("en-IN")}${suffix}`;
}

// ── Page ─────────────────────────────────────────────────────
export default async function MarketingPage() {
  type MarketingHomeContent = Awaited<ReturnType<typeof getHomePageContent>>;

  const fallbackHomeContent: MarketingHomeContent = {
    stats: [],
    domains: [],
    learnItems: [],
    featuredCourses: [],
    whyItems: [],
    collections: [],
    announcement: null,
  };

  let homeContent: MarketingHomeContent = fallbackHomeContent;

  try {
    homeContent = await getHomePageContent();
  } catch {
    homeContent = fallbackHomeContent;
  }

  const stats = homeContent.stats;
  const domains = homeContent.domains;
  const whyItems = homeContent.whyItems;
  const featuredCourse = homeContent.featuredCourses[0] ?? null;
  const heroDescription =
    homeContent.learnItems[0]?.desc?.trim() ||
    "Class 6 se 12 tak — har subject ke notes, video courses, aur live sessions. Coaching ki zaroorat nahi, Bhaiya hai na.";

  const announcement = homeContent.announcement;
  const collections = homeContent.collections;

  return (
    <>
      <AnnouncementBanner announcement={announcement} />

      {/* ═══════════════════════════════════════════════════
          SECTION 1 — Hero (Editorial Split)
      ═══════════════════════════════════════════════════ */}
      <section
          aria-label="Hero"
          className="section-pad relative overflow-hidden"
        >
          {/* Faint warm glow — kept at a whisper so the photography leads */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="absolute -top-40 -left-40 w-[560px] h-[560px] rounded-full opacity-[0.05] blur-[120px]"
              style={{ background: "var(--accent)" }}
            />
          </div>

          <div className="relative mx-auto max-w-5xl px-4 sm:px-6">
            <div className="grid gap-16 lg:grid-cols-2 lg:items-center">
              {/* Left — Typography block */}
              <div className="flex flex-col gap-6">
                <RevealWrapper>
                  <span className="eyebrow">
                    Learn from Amar Bhaiya
                  </span>
                </RevealWrapper>

                <RevealWrapper className="stagger-1">
                  <h1 className="max-w-[11ch] font-heading text-[clamp(2.5rem,8vw,5rem)] font-normal leading-[1.02] tracking-[-0.02em] text-foreground">
                    Padhai simple,{" "}
                    <span
                      className="inline-block"
                      style={{
                        background: "var(--accent)",
                        WebkitBackgroundClip: "text",
                        WebkitTextFillColor: "transparent",
                        backgroundClip: "text",
                      }}
                    >
                      honest
                    </span>
                    {" "}aur useful.
                  </h1>
                </RevealWrapper>

                <RevealWrapper className="stagger-2">
                  <p className="max-w-prose text-base font-medium leading-7 text-foreground/65 sm:text-lg sm:leading-8">
                    {heroDescription}
                  </p>
                </RevealWrapper>

                <RevealWrapper className="stagger-3 flex flex-wrap gap-3 pt-2">
                  <MagneticCta
                    href="/courses"
                    className="font-bold px-7 bg-accent text-accent-foreground glow-accent-sm active:scale-[0.97] transition-transform"
                  >
                    Courses dekho
                    <svg className="ml-2 w-4 h-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </MagneticCta>
                  <MagneticCta
                    href="/notes"
                    variant="outline"
                    className="font-semibold px-7"
                  >
                    Free notes
                  </MagneticCta>
                </RevealWrapper>

                {/* Stats row */}
                {stats.length > 0 ? (
                  <RevealWrapper className="stagger-4 flex flex-wrap gap-6 pt-4 border-t border-border/40">
                    {stats.map((stat) => (
                      <div key={stat.label} className="flex flex-col">
                        <span className="text-xl font-black text-foreground leading-none">
                          {formatStatValue(stat.end, stat.suffix)}
                        </span>
                        <span className="text-xs text-foreground/60 font-medium mt-0.5">{stat.label}</span>
                      </div>
                    ))}
                  </RevealWrapper>
                ) : null}
              </div>

              {/* Right — Classroom photography + floating course card.
                  Real teaching environment, no stock imagery — matches the
                  "Real rooms. Real sessions." positioning. */}
              <RevealWrapper className="stagger-2">
                <div className="relative">
                  <figure className="relative overflow-hidden rounded-[calc(var(--radius)+4px)] border border-border/60 shadow-[var(--overlay-shadow)]">
                    <div className="relative aspect-[4/5] w-full sm:aspect-[5/6]">
                      <Image
                        src="/images/IMG_9129.webp"
                        alt="Amar Bhaiya teaching students in a live classroom session"
                        fill
                        priority
                        sizes="(max-width: 1024px) 100vw, 560px"
                        className="object-cover"
                      />
                    </div>
                    <figcaption className="absolute left-3 top-3 rounded-full border border-border/40 bg-background/85 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-foreground/70 backdrop-blur">
                      Live classroom, real teaching
                    </figcaption>
                  </figure>

                  {/* Floating course card over the photo */}
                  {featuredCourse ? (
                    <div className="card-bezel absolute -bottom-5 left-4 right-4 sm:-bottom-6 sm:left-6 sm:right-auto sm:w-[19.5rem]">
                      <div className="card-bezel-inner p-4 sm:p-5">
                        <div className="flex flex-col gap-3">
                          <div className="flex items-center gap-3">
                            <div
                              className="flex size-9 shrink-0 items-center justify-center rounded-lg font-heading text-base font-normal text-accent"
                              style={{ background: "color-mix(in oklab, var(--accent) 12%, transparent)" }}
                              aria-hidden="true"
                            >
                              A
                            </div>
                            <div className="min-w-0">
                              <p className="truncate font-bold text-sm text-foreground">{featuredCourse.title}</p>
                              <p className="truncate text-xs text-foreground/60">
                                {featuredCourse.sub || "Popular with active students"}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2 text-xs font-semibold text-foreground/70">
                            <span className="rounded-full bg-surface-hover px-2 py-1">{featuredCourse.level}</span>
                            <span className="rounded-full bg-surface-hover px-2 py-1">{featuredCourse.students} learners</span>
                            <span className="rounded-full bg-surface-hover px-2 py-1">{featuredCourse.price}</span>
                          </div>
                          {featuredCourse.note ? (
                            <p className="text-xs leading-5 text-foreground/60">{featuredCourse.note}</p>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </RevealWrapper>
            </div>
          </div>
        </section>

        {/* Trust strip — social proof */}
        <section aria-label="Trust indicators" className="mx-auto -mt-4 max-w-5xl px-4 sm:px-6">
          <RevealWrapper>
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl border border-border/40 bg-surface/70 px-4 py-3 text-center text-xs font-semibold leading-5 text-foreground/60 sm:gap-x-6">
              <span className="inline-flex items-center gap-1.5"><span className="text-accent">★</span> 4.8/5 from students</span>
              <span className="hidden sm:inline opacity-30">·</span>
              <span>10k+ learners</span>
              <span className="hidden sm:inline opacity-30">·</span>
              <span>Free notes for Class 6–12</span>
              <span className="hidden sm:inline opacity-30">·</span>
              <span className="hidden sm:inline">No spam, just clarity</span>
            </div>
          </RevealWrapper>
        </section>

        {/* ═══════════════════════════════════════════════════
            SECTION 2 — Subjects bento grid
        ═══════════════════════════════════════════════════ */}
        <section aria-labelledby="subjects-heading" className="section-pad-sm">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealWrapper className="mb-10 text-center">
              <span className="eyebrow mb-4 mx-auto">Subjects</span>
              <h2 id="subjects-heading" className="text-[clamp(1.75rem,5vw,3rem)] font-normal tracking-[-0.02em]">
                Har subject covered.
              </h2>
              <p className="mx-auto mt-3 max-w-prose text-sm leading-6 text-foreground/60 sm:text-base">
                Expert-crafted content for every NCERT chapter, every class.
              </p>
            </RevealWrapper>

            {/* Responsive subject grid */}
            {domains.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
                {domains.slice(0, 6).map((domain, i) => (
                  <RevealWrapper
                    key={`${domain.title}-${i}`}
                    className={`stagger-${Math.min(i + 1, 5)}`}
                  >
                    <Link
                      href="/courses"
                      className="block group"
                    >
                      <div
                        className="card-bezel h-full"
                        style={{
                          background: `color-mix(in oklab, var(--surface) 88%, ${DOMAIN_COLORS[i % DOMAIN_COLORS.length]} 12%)`,
                        }}
                      >
                        <div className="card-bezel-inner p-5 flex flex-col gap-3 min-h-[120px] group-hover:bg-surface/80 transition-colors duration-300">
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-black" style={{ background: `color-mix(in oklab, ${DOMAIN_COLORS[i % DOMAIN_COLORS.length]} 15%, transparent)`, color: DOMAIN_COLORS[i % DOMAIN_COLORS.length] }} aria-hidden="true">
                            {domain.title.charAt(0)}
                          </div>
                          <div>
                            <p className="font-bold text-sm text-foreground">{domain.title}</p>
                            <p className="text-xs text-foreground/60 mt-0.5">{domain.sub}</p>
                          </div>
                          <span
                            className="text-xs font-semibold self-start opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all duration-300"
                            style={{ color: DOMAIN_COLORS[i % DOMAIN_COLORS.length] }}
                          >
                            Explore &gt;
                          </span>
                        </div>
                      </div>
                    </Link>
                  </RevealWrapper>
                ))}
              </div>
            ) : (
              <RevealWrapper>
                <div className="card-bezel">
                  <div className="card-bezel-inner p-5 text-sm text-foreground/60">
                    Subject highlights appear here once live homepage content is published.
                  </div>
                </div>
              </RevealWrapper>
            )}
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════
            SECTION 3 — Featured Collections
        ═══════════════════════════════════════════════════ */}
        {collections.length > 0 && (
          <section aria-labelledby="collections-heading" className="section-pad-sm">
            <div className="mx-auto max-w-5xl px-4 sm:px-6">
              <RevealWrapper className="mb-8">
                <span className="eyebrow mb-3 mx-auto">Collections</span>
                <h2 id="collections-heading" className="text-[clamp(1.5rem,4vw,2.5rem)] font-normal tracking-[-0.02em] text-center">
                  Curated learning packs
                </h2>
              </RevealWrapper>

              <div className="flex gap-4 overflow-x-auto pb-4 snap-x snap-mandatory scrollbar-none">
                {collections.map((collection, i) => (
                  <RevealWrapper
                    key={collection.id}
                    className={`stagger-${Math.min(i + 1, 4)} snap-start shrink-0 w-[280px] sm:w-[320px]`}
                  >
                    <div className="card-bezel h-full">
                      <div
                        className="card-bezel-inner p-6 flex flex-col gap-4 min-h-[200px] relative overflow-hidden"
                        style={{
                          ...(collection.bgColor ? {
                            background: `linear-gradient(135deg, ${collection.bgColor}18, ${collection.bgColor}06)`,
                          } : {}),
                        }}
                      >
                        {/* Banner background image */}
                        {collection.imageUrl && (
                          <div
                            className="absolute inset-0 opacity-10 bg-cover bg-center"
                            style={{ backgroundImage: `url(${collection.imageUrl})` }}
                            aria-hidden="true"
                          />
                        )}

                        <div className="relative z-10">
                          <div
                            className="w-12 h-12 rounded-xl flex items-center justify-center text-lg font-black"
                            style={{
                              background: collection.bgColor
                                ? `color-mix(in oklab, ${collection.bgColor} 15%, transparent)`
                                : "color-mix(in oklab, var(--accent) 12%, transparent)",
                              color: collection.bgColor || "var(--accent)",
                            }}
                            aria-hidden="true"
                          >
                            {i + 1}
                          </div>
                        </div>
                        <div className="relative z-10 flex-1">
                          <h3 className="font-bold text-base text-foreground">{collection.title}</h3>
                          {collection.subtitle && (
                            <p className="text-sm text-foreground/55 mt-1 leading-relaxed">
                              {collection.subtitle}
                            </p>
                          )}
                          <p className="text-xs text-foreground/55 mt-2">
                            {collection.courseSlugs.length} course{collection.courseSlugs.length === 1 ? "" : "s"}
                          </p>
                        </div>
                        <Link
                          href={collection.courseSlugs[0] ? `/courses/${collection.courseSlugs[0]}` : "/courses"}
                          className="relative z-10 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] hover:opacity-80 transition-opacity"
                          style={{ color: collection.bgColor || "var(--accent)" }}
                        >
                          {collection.cta || "Explore"}
                          <ArrowRight className="size-3.5" />
                        </Link>
                      </div>
                    </div>
                  </RevealWrapper>
                ))}
              </div>

              <RevealWrapper>
                <div className="mt-6 text-center">
                  <Button asChild variant="outline" className="font-semibold px-7">
                    <Link href="/courses">View all courses</Link>
                  </Button>
                </div>
              </RevealWrapper>
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════
            SECTION 4 — Features
        ═══════════════════════════════════════════════════ */}
        <section aria-labelledby="features-heading" className="section-pad">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealWrapper className="mb-12 text-center">
              <span className="eyebrow mb-4 mx-auto">Why amarbhaiya.in?</span>
              <h2 id="features-heading" className="text-[clamp(1.75rem,5vw,3rem)] font-normal tracking-[-0.02em]">
                Simple. Honest. Useful.
              </h2>
            </RevealWrapper>

            {whyItems.length > 0 ? (
              <GlowFeatureCards
                items={whyItems.slice(0, 4).map((item, i) => ({
                  title: item.title,
                  body: item.body,
                  index: i,
                }))}
              />
            ) : (
              <RevealWrapper>
                <div className="card-bezel">
                  <div className="card-bezel-inner p-6 text-sm text-foreground/60">
                    Platform highlights appear automatically from published marketing content.
                  </div>
                </div>
              </RevealWrapper>
            )}
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════
            SECTION 5 — How it works
        ═══════════════════════════════════════════════════ */}
        <section aria-labelledby="how-heading" className="section-pad-sm">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealWrapper className="mb-10 text-center">
              <span className="eyebrow mb-4 mx-auto">How it works</span>
              <h2 id="how-heading" className="text-[clamp(1.75rem,5vw,3rem)] font-normal tracking-[-0.02em]">
                Three steps, zero friction.
              </h2>
              <p className="mx-auto mt-3 max-w-prose text-sm leading-6 text-foreground/60 sm:text-base">
                From a free account to your first finished chapter in under five minutes.
              </p>
            </RevealWrapper>

            <div className="grid gap-4 sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Banao free account",
                  body: "Email aur password se free account banao — koi card nahi, koi trial trap nahi.",
                },
                {
                  step: "02",
                  title: "Chuno apna path",
                  body: "Class aur subject ke hisaab se notes, course, ya live session pehle milega jo actual me useful hai.",
                },
                {
                  step: "03",
                  title: "Roshni karo, results dekho",
                  body: "Chhote structured lessons se chapter complete karo aur progress ko practical rakho.",
                },
              ].map((item, i) => (
                <RevealWrapper key={item.step} className={`stagger-${Math.min(i + 1, 3)}`}>
                  <div className="card-bezel h-full">
                    <div className="card-bezel-inner p-6 flex flex-col gap-4">
                      <span className="font-black text-4xl leading-none opacity-[0.16]" aria-hidden="true">
                        {item.step}
                      </span>
                      <div>
                        <h3 className="font-bold text-base text-foreground">{item.title}</h3>
                        <p className="text-sm text-foreground/55 mt-1 leading-relaxed">{item.body}</p>
                      </div>
                    </div>
                  </div>
                </RevealWrapper>
              ))}
            </div>

            <RevealWrapper className="mt-8 text-center">
              <MagneticCta
                href={dashboardPath("/register")}
                className="font-bold px-8 bg-accent text-accent-foreground glow-accent-sm"
              >
                Start now — it&apos;s free
              </MagneticCta>
            </RevealWrapper>
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════
            SECTION 6 — Testimonials
        ═══════════════════════════════════════════════════ */}
        <section aria-labelledby="testimonials-heading" className="section-pad-sm">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealWrapper className="mb-10 text-center">
              <span className="eyebrow mb-4 mx-auto">From students</span>
              <h2 id="testimonials-heading" className="text-[clamp(1.75rem,5vw,3rem)] font-normal tracking-[-0.02em]">
                4.8/5 — aur rising.
              </h2>
              <p className="mx-auto mt-3 max-w-prose text-sm leading-6 text-foreground/60 sm:text-base">
                Real notes about what learning actually feels like here.
              </p>
            </RevealWrapper>

            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  quote: "Coaching ke notes mushkil the. Yahan har chapter ka free note seedha aur dry nahi — actually samajh me aata hai.",
                  name: "Class 10 student",
                  detail: "Science · Board prep",
                },
                {
                  quote: "Course kharidne se pehle poora curriculum dekh sakte the. Paid hone ka matlab yahan tabhi hota hai jab value clear ho.",
                  name: "Class 12 student",
                  detail: "Maths · Competitive prep",
                },
                {
                  quote: "Mere bete ko structured lessons ne lagatar padhna easy bana diya. Progress track karna bhi aasaan hai.",
                  name: "Parent",
                  detail: "Guardian of Class 8 student",
                },
              ].map((item, i) => (
                <RevealWrapper key={item.name} className={`stagger-${Math.min(i + 1, 3)}`}>
                  <div className="card-bezel h-full">
                    <div className="card-bezel-inner p-6 flex flex-col gap-4">
                      <div className="flex gap-0.5 text-accent" aria-label="5 out of 5 stars" role="img">
                        {Array.from({ length: 5 }).map((_, j) => (
                          <svg key={j} width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2l2.95 6.27 6.9.92-5.05 4.87 1.26 6.84L12 17.9l-6.06 3.03 1.26-6.84L2.15 9.19l6.9-.92L12 2z" />
                          </svg>
                        ))}
                      </div>
                      <p className="text-sm font-medium leading-7 text-foreground/80">
                        &ldquo;{item.quote}&rdquo;
                      </p>
                      <div className="mt-auto">
                        <p className="font-bold text-sm text-foreground">{item.name}</p>
                        <p className="text-xs text-foreground/60 mt-0.5">{item.detail}</p>
                      </div>
                    </div>
                  </div>
                </RevealWrapper>
              ))}
            </div>
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════
            SECTION 7 — CTA Banner
        ═══════════════════════════════════════════════════ */}
        <section aria-labelledby="classroom-heading" className="section-pad-sm">
          <div className="mx-auto max-w-5xl space-y-7 px-4 sm:px-6">
            <RevealWrapper>
              <SectionHeading
                eyebrow="Inside the classroom"
                title="Real rooms. Real sessions. No stock photos."
                description="Yeh wahi classes hain jahan notes se lekar doubts tak sab hota hai — the same teaching you get here runs offline too."
                titleAs="h2"
              />
            </RevealWrapper>

            {/* Wide panorama band */}
            <RevealWrapper className="stagger-1">
              <figure className="card-bezel overflow-hidden">
                <div className="relative aspect-[21/9] w-full sm:aspect-[32/9]">
                  <Image
                    src="/images/IMG_1324.webp"
                    alt="Amar Bhaiya taking a classroom session"
                    fill
                    sizes="(max-width: 1024px) 100vw, 1024px"
                    className="object-cover"
                  />
                </div>
              </figure>
            </RevealWrapper>

            {/* Mosaic grid */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  src: "/images/IMG_9130.webp",
                  alt: "Students during a study session",
                  label: "Classroom sessions",
                  ratio: "aspect-[4/5]",
                },
                {
                  src: "/images/IMG_8616.webp",
                  alt: "Teaching in progress at the whiteboard",
                  label: "Board-level explanations",
                  ratio: "aspect-[4/5]",
                },
                {
                  src: "/images/IMG_2118.webp",
                  alt: "Study material being walked through",
                  label: "Notes-first approach",
                  ratio: "aspect-[4/5] lg:aspect-[3/4]",
                },
              ].map((photo, index) => (
                <RevealWrapper key={photo.src} className={`stagger-${index + 2}`}>
                  <figure className="card-bezel group overflow-hidden">
                    <div className={`relative ${photo.ratio} w-full`}>
                      <Image
                        src={photo.src}
                        alt={photo.alt}
                        fill
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 340px"
                        className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                      />
                      <figcaption className="absolute bottom-3 left-3 rounded-full border border-border/40 bg-background/80 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-foreground/70 backdrop-blur">
                        {photo.label}
                      </figcaption>
                    </div>
                  </figure>
                </RevealWrapper>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="cta-heading" className="section-pad-sm pb-safe">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealWrapper>
              <div className="card-bezel relative overflow-hidden">
                <div className="card-bezel-inner relative flex flex-col items-center gap-6 px-6 py-10 text-center sm:px-8 sm:py-14">
                  {/* Hairline accent edge — restrained, no glow blob */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent"
                  />

                  <span className="eyebrow relative z-10">Start today</span>
                  <h2
                    id="cta-heading"
                    className="relative z-10 text-[clamp(2rem,6vw,3.5rem)] font-normal tracking-[-0.02em] text-foreground max-w-xl leading-tight"
                  >
                    Ek course free mein shuru karo.
                  </h2>
                  <p className="relative z-10 text-foreground/60 max-w-sm text-base leading-relaxed">
                    Account banao — free hai. Har chapter ka notes bhi free hai. Shuruaat karo aaj.
                  </p>
                  <div className="relative z-10 flex flex-wrap gap-3 justify-center">
                    <MagneticCta
                      href={dashboardPath("/register")}
                      className="font-bold px-8 bg-accent text-accent-foreground glow-accent-sm"
                    >
                      Free account banao
                    </MagneticCta>
                    <MagneticCta
                      href="/courses"
                      variant="outline"
                      className="font-semibold px-8"
                    >
                      Courses browse karo
                    </MagneticCta>
                  </div>
                </div>
              </div>
            </RevealWrapper>
          </div>
        </section>
    </>
  );
}
