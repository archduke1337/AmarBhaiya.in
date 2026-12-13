import type { Metadata } from "next";
import Image from "next/image";

import { RetroPanel } from "@/components/marketing/retro-panel";
import { SectionHeading } from "@/components/marketing/section-heading";
import { RevealWrapper } from "@/components/ui/reveal-wrapper";

import { getAboutPageContent } from "@amarbhaiya/server/appwrite/marketing-content";

export const metadata: Metadata = {
  title: "About",
  description:
    "Know the story behind amarbhaiya.in and the mission to make practical learning accessible for students.",
  alternates: { canonical: "/about" },
};

const workingRules = [
  {
    title: "Clarity over showing off",
    detail:
      "It is better to explain one chapter properly than to impress students with ten vague promises that do not survive real study pressure.",
  },
  {
    title: "Practice sits close to the explanation",
    detail:
      "Students should not need five tabs, three downloads, and guesswork to move from understanding to doing.",
  },
  {
    title: "Respect the life a student is actually living",
    detail:
      "Time, money, language, confidence, parents, school pressure, and tired evenings all matter. The product should respond to that reality.",
  },
];

export default async function AboutPage() {
  const aboutContent = await getAboutPageContent();

  return (
    <div className="site-container space-y-16 py-12 sm:py-16 xl:space-y-20 xl:py-20">
      <section className="mx-auto grid max-w-6xl gap-6 xl:grid-cols-[1.08fr_0.92fr]">
        <SectionHeading
          eyebrow="About"
          title="Built for students who want fewer speeches and more signal."
          description="amarbhaiya.in exists to reduce confusion at the exact moment students need help. The goal is not to sound big from a distance. The goal is to make the next move feel clearer when the pressure is real."
          titleAs="h1"
        />
        <div className="grid gap-4 xl:translate-y-8">
          <RetroPanel tone="accent" size="lg" className="space-y-4">
            <p className="site-kicker font-sans">
              Operating principle
            </p>
            <p className="text-lg font-bold leading-8 tracking-[-0.03em]">
              Practical learning only works when the teaching feels close to the actual mess students are navigating, not detached from it.
            </p>
          </RetroPanel>
          <RetroPanel tone="card" className="space-y-3">
            <p className="site-kicker font-sans">
              What that means in practice
            </p>
            <p className="text-sm font-medium leading-7 text-foreground/80">
              Stronger structure, direct language, and fewer decorative promises that collapse the moment a student gets stuck or loses momentum.
            </p>
          </RetroPanel>
        </div>
      </section>

      {/* Photo proof — real teaching environment, no stock imagery */}
      <section aria-label="Photos from our classroom" className="mx-auto max-w-6xl">
        <div className="grid gap-3 lg:grid-cols-[1.35fr_0.65fr]">
          <RevealWrapper>
            <figure className="card-bezel group h-full overflow-hidden">
              <div className="relative aspect-[16/10] w-full lg:aspect-auto lg:h-full lg:min-h-80">
                <Image
                  src="/images/IMG_9133.webp"
                  alt="Amar Bhaiya teaching in a live session"
                  fill
                  sizes="(max-width: 1024px) 100vw, 680px"
                  className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                />
                <figcaption className="absolute bottom-3 left-3 rounded-full border border-border/40 bg-background/80 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-foreground/70 backdrop-blur">
                  Live teaching sessions
                </figcaption>
              </div>
            </figure>
          </RevealWrapper>
          <div className="grid gap-3">
            <RevealWrapper className="stagger-1">
              <figure className="card-bezel overflow-hidden">
                <div className="relative aspect-[16/10] w-full">
                  <Image
                    src="/images/IMG_2175.webp"
                    alt="Students working through practice problems"
                    fill
                    sizes="(max-width: 1024px) 100vw, 320px"
                    className="object-cover"
                  />
                </div>
              </figure>
            </RevealWrapper>
            <RevealWrapper className="stagger-2">
              <figure className="card-bezel overflow-hidden">
                <div className="relative aspect-[16/10] w-full">
                  <Image
                    src="/images/IMG_1548.webp"
                    alt="Study material and notes used in class"
                    fill
                    sizes="(max-width: 1024px) 100vw, 320px"
                    className="object-cover"
                  />
                </div>
              </figure>
            </RevealWrapper>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl space-y-8">
        <SectionHeading
          eyebrow="Identity layers"
          title="More than a teacher. Still grounded in teaching."
          description="The platform works because Amar Bhaiya is not presented as a distant expert. The voice comes from teaching, building, and understanding the real trade-offs students live with."
        />
        {aboutContent.identityCards.length === 0 ? (
          <RetroPanel tone="muted">
            <p className="text-sm font-medium text-muted-foreground">
              Identity blocks are not configured yet.
            </p>
          </RetroPanel>
        ) : null}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {aboutContent.identityCards.map((item, index) => (
            <RetroPanel
              key={item.title}
              tone={index % 3 === 0 ? "card" : index % 3 === 1 ? "secondary" : "accent"}
              className="space-y-3"
            >
              <p className="site-kicker font-sans">
                Layer {index + 1}
              </p>
              <h3 className="font-heading text-2xl font-normal tracking-[-0.02em]">
                {item.title}
              </h3>
              <p className="text-sm font-medium leading-6 text-foreground/80">{item.detail}</p>
            </RetroPanel>
          ))}
        </div>
      </section>

      {/* Editorial band — the actual room where the teaching happens.
          Wide classroom panorama keeps the story rooted in real sessions. */}
      <section aria-label="The classroom" className="mx-auto max-w-6xl space-y-3">
        <RevealWrapper>
          <figure className="card-bezel overflow-hidden">
            <div className="relative aspect-[21/9] w-full sm:aspect-[32/9]">
              <Image
                src="/images/IMG_1322.webp"
                alt="Panoramic view of Amar Bhaiya's classroom during a session"
                fill
                sizes="(max-width: 1024px) 100vw, 1024px"
                className="object-cover"
              />
            </div>
            <figcaption className="flex items-center justify-between gap-3 border-t border-border/40 px-4 py-3 sm:px-5">
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-foreground/60">
                The room where lessons actually happen
              </span>
              <span className="hidden text-xs font-medium text-foreground/55 sm:block">
                No studios, no sets
              </span>
            </figcaption>
          </figure>
        </RevealWrapper>
      </section>

      <section className="mx-auto grid max-w-6xl gap-6 xl:grid-cols-[0.88fr_1.12fr]">
        <RetroPanel tone="secondary" size="lg" className="space-y-5">
          <SectionHeading
            eyebrow="Working rules"
            title="The platform should feel rigorous, not loud for the sake of it."
            description="The design can have character. The experience still has to feel calm, structured, and trustworthy enough for school students, parents, and serious learners."
            titleAs="h2"
          />
        </RetroPanel>
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-1">
          {workingRules.map((rule, index) => (
            <RetroPanel
              key={rule.title}
              tone={index === 1 ? "muted" : "card"}
              className="space-y-3"
            >
              <p className="site-kicker font-sans">
                Rule {index + 1}
              </p>
              <h3 className="font-heading text-2xl font-normal tracking-[-0.02em]">
                {rule.title}
              </h3>
              <p className="text-sm font-medium leading-7 text-foreground/80">{rule.detail}</p>
            </RetroPanel>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl space-y-8">
        <SectionHeading
          eyebrow="Journey"
          title="A timeline that earns the point of view."
          description="This is the part that matters: not a polished origin story, but the sequence of experiments, mistakes, and corrections that shaped the teaching style."
        />
        {aboutContent.journey.length === 0 ? (
          <RetroPanel tone="muted">
            <p className="text-sm font-medium text-muted-foreground">
              Journey timeline is not configured yet.
            </p>
          </RetroPanel>
        ) : null}
        <div className="space-y-4">
          {aboutContent.journey.map((item, index) => (
            <RetroPanel
              key={`${item.year}-${item.title}`}
              tone={index % 2 === 0 ? "card" : "muted"}
              className="grid gap-5 md:grid-cols-[120px_1fr] md:items-start"
            >
              <p className="font-heading text-sm font-black uppercase tracking-[0.2em] text-primary">
                {item.year}
              </p>
              <div className="space-y-2">
                <h3 className="font-heading text-2xl font-normal tracking-[-0.02em]">
                  {item.title}
                </h3>
                <p className="text-sm font-medium leading-7 text-foreground/80">{item.detail}</p>
              </div>
            </RetroPanel>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-5xl">
        <RetroPanel tone="primary" size="lg" className="space-y-5">
          <p className="site-kicker font-sans">
            Mission
          </p>
          <p className="text-2xl font-bold leading-9 tracking-[-0.04em] text-foreground md:text-3xl md:leading-10">
            {aboutContent.mission || "Mission content is not configured yet."}
          </p>
          <p className="max-w-3xl text-sm font-medium leading-7 text-foreground/80">
            If a student leaves with more clarity, more confidence, and one obvious next move, the platform did its job. If they also start believing a little more in themselves because of that experience, it did something even better.
          </p>
        </RetroPanel>
      </section>
    </div>
  );
}
