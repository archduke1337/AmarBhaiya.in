import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // PERF-01: do not block every public page on getLoggedInUser(). The
  // Navbar fetches /api/auth/me client-side when unauthenticated, so it
  // resolves the logged-in state itself; UX-03: the root layout already
  // renders a SkipLink targeting #main, so no duplicate here.
  return (
    <div className="flex flex-col min-h-dvh bg-background">
      <Navbar initialAuthenticated={false} />
      {/* Spacer for fixed island navbar (4.5rem nav + safe area) */}
      <div className="h-[calc(4.5rem+var(--safe-top)+0.75rem)] sm:h-[calc(5rem+var(--safe-top))]" aria-hidden="true" />

      <main id="main" className="flex-1 scroll-mt-40">
        {children}
      </main>

      <Footer />
    </div>
  );
}
