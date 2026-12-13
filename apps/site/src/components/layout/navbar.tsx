"use client";

/**
 * Navbar — Fluid Island Nav
 * ─────────────────────────
 * Floating glass pill detached from the top.
 * Optimized for iOS/Android: 44px touch targets, safe-area aware.
 */

import { dashboardPath } from "@/lib/dashboard-url";
import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useSyncExternalStore } from "react";
import { useTheme } from "@/components/theme/theme-provider";

const subscribe = () => () => {};

// ── Nav Links ─────────────────────────────────────────────────
const NAV_LINKS = [
  { label: "Courses",  href: "/courses" },
  { label: "Notes",    href: "/notes"   },
  { label: "Live",     href: dashboardPath("/app/live") },
  { label: "About",    href: "/about"   },
] as const;

// ── Icons (inline SVG — lightweight, no dep) ──────────────────
function MenuIcon({ open }: { open: boolean }) {
  return (
    <span className="relative flex w-5 h-5 items-center justify-center" aria-hidden="true">
      {/* Top bar */}
      <span
        className="absolute h-[1.5px] w-5 bg-current transition-all duration-300"
        style={{
          transform: open ? "translateY(0) rotate(45deg)" : "translateY(-5px)",
        }}
      />
      {/* Middle bar */}
      <span
        className="absolute h-[1.5px] bg-current transition-all duration-300"
        style={{
          width: open ? 0 : "1.25rem",
          opacity: open ? 0 : 1,
        }}
      />
      {/* Bottom bar */}
      <span
        className="absolute h-[1.5px] w-5 bg-current transition-all duration-300"
        style={{
          transform: open ? "translateY(0) rotate(-45deg)" : "translateY(5px)",
        }}
      />
    </span>
  );
}

function SunIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" strokeWidth="1.5" stroke="currentColor" aria-hidden="true">
      <circle cx="12" cy="12" r="4.5"/>
      <path d="M12 2v2M12 20v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M2 12h2M20 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" strokeWidth="1.5" stroke="currentColor" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
    </svg>
  );
}

// ── Navbar component ──────────────────────────────────────────
export function Navbar({ initialAuthenticated = false }: { initialAuthenticated?: boolean }) {
  const [menuOpen, setMenuOpen]   = useState(false);
  const [scrolled, setScrolled]  = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const menuRef                   = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  // Detect scroll to add / remove background on island
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Close menu on route change / resize
  useEffect(() => {
    const onResize = () => { if (window.innerWidth >= 768) setMenuOpen(false); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Trap body scroll when menu is open — preserve scroll offset for iOS
  useEffect(() => {
    if (!menuOpen) return;
    const scrollY = window.scrollY;
    const body = document.body;
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    return () => {
      body.style.position = "";
      body.style.top = "";
      body.style.left = "";
      body.style.right = "";
      body.style.width = "";
      window.scrollTo(0, scrollY);
    };
  }, [menuOpen]);

  // Focus management: move focus into menu, trap Tab, close on Escape
  const menuToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const menu = menuRef.current;
    if (!menu) return;
    const focusable = Array.from(menu.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    first?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuToggleRef.current?.focus();
      } else if (e.key === "Tab" && focusable.length > 0) {
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const [authenticated, setAuthenticated] = useState(initialAuthenticated);

  useEffect(() => {
    // Only fetch if initial server value was false (avoid waterfall for logged-in)
    if (initialAuthenticated) return;
    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => setAuthenticated(data.authenticated))
      .catch(() => setAuthenticated(false));
  }, [initialAuthenticated]);

  const toggleTheme = () => setTheme(resolvedTheme === "dark" ? "light" : "dark");
  const isDark = mounted ? resolvedTheme === "dark" : false;

  return (
    <>
      {/* ── Main nav bar ──────────────────────────────────── */}
      <header
        className="fixed top-0 inset-x-0 z-40 pt-safe"
        style={{ paddingTop: `max(0.75rem, var(--safe-top))` }}
      >
        <div className="mx-auto w-full max-w-6xl px-3 sm:px-6">
          {/* Island pill */}
          <nav
            className="nav-island flex min-h-12 items-center justify-between gap-2 px-3 py-1.5 transition-all duration-300 sm:px-4"
            style={{
              boxShadow: scrolled
                ? "0 8px 32px oklch(0 0 0 / 0.20)"
                : undefined,
            }}
            aria-label="Main navigation"
          >
            {/* Logo */}
            <Link
              href="/"
              className="flex items-center gap-2 group"
              aria-label="amarbhaiya.in — home"
            >
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black"
                style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
                aria-hidden="true"
              >
                A
              </span>
              <span className="font-bold text-sm tracking-[-0.03em] text-foreground/90 hidden sm:block">
                amarbhaiya<span className="text-accent">.in</span>
              </span>
            </Link>

            {/* Desktop links */}
            <ul className="hidden md:flex items-center gap-1" role="list">
              {NAV_LINKS.map((link) => {
                const isActive = pathname === link.href || pathname.startsWith(link.href + "/");
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      aria-current={isActive ? "page" : undefined}
                      className={`px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200 min-h-[44px] flex items-center ${
                        isActive
                          ? "bg-surface text-foreground shadow-sm"
                          : "text-foreground/70 hover:text-foreground hover:bg-surface"
                      }`}
                    >
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>

            {/* Right actions */}
            <div className="flex items-center gap-2">
              {/* Search */}
                <Button asChild variant="ghost" size="icon-sm" aria-label="Search courses" className="hidden sm:flex text-foreground/60 hover:text-foreground">
                <Link href="/courses">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20L16.5 16.5" />
                  </svg>
                </Link>
              </Button>
              {/* Theme toggle */}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={toggleTheme}
                aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
                className="text-foreground/60 hover:text-foreground"
              >
                {isDark ? <SunIcon /> : <MoonIcon />}
              </Button>

              {authenticated ? (
                <Button asChild size="sm" className="font-bold bg-accent text-accent-foreground hover:shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_35%,transparent)]">
                  <Link href={dashboardPath("/app/dashboard")}>Dashboard</Link>
                </Button>
              ) : (
                <>
                  <Button asChild variant="ghost" size="sm" className="hidden sm:flex font-semibold">
                    <Link href={dashboardPath("/login")}>Login</Link>
                  </Button>
                  <Button asChild size="sm" className="font-bold bg-accent text-accent-foreground hover:shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_35%,transparent)]">
                    <Link href={dashboardPath("/register")}>Start free</Link>
                  </Button>
                </>
              )}

              {/* Mobile hamburger */}
              <Button
                ref={menuToggleRef}
                variant="ghost"
                size="icon-sm"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                aria-expanded={menuOpen}
                aria-controls="mobile-menu"
                className="md:hidden min-h-11 min-w-11 text-foreground/70 hover:text-foreground"
              >
                <MenuIcon open={menuOpen} />
              </Button>
            </div>
          </nav>
        </div>
      </header>

      {/* ── Mobile overlay menu ───────────────────────────── */}
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-30 md:hidden transition-all duration-500"
        style={{
          backdropFilter: menuOpen ? "blur(20px) saturate(160%)" : undefined,
          WebkitBackdropFilter: menuOpen ? "blur(20px) saturate(160%)" : undefined,
          background: menuOpen
            ? "color-mix(in oklab, var(--background) 88%, transparent)"
            : "transparent",
          pointerEvents: menuOpen ? "auto" : "none",
          opacity: menuOpen ? 1 : 0,
        }}
        aria-hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
      />

      {/* Menu panel — UX-01: inert + aria-hidden while closed so its
          links are removed from tab order and the a11y tree */}
      <div
        id="mobile-menu"
        ref={menuRef}
        role="dialog"
        aria-modal="true"
        aria-label="Mobile navigation"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        className="fixed inset-x-0 top-0 z-35 md:hidden flex flex-col transition-all duration-500"
        style={{
          paddingTop: `max(5rem, calc(var(--safe-top) + 5rem))`,
          paddingBottom: `max(2rem, var(--safe-bottom))`,
          transform: menuOpen ? "translateY(0)" : "translateY(-100%)",
          opacity: menuOpen ? 1 : 0,
          pointerEvents: menuOpen ? "auto" : "none",
        }}
      >
        <nav className="px-6 flex flex-col gap-1" aria-label="Mobile navigation links">
          {NAV_LINKS.map((link, i) => {
            const isActive = pathname === link.href || pathname.startsWith(link.href + "/");
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                aria-current={isActive ? "page" : undefined}
                className={`reveal in-view flex items-center px-4 py-4 rounded-2xl text-xl font-bold transition-all duration-300 min-h-[60px] ${
                  isActive ? "bg-surface text-foreground shadow-sm" : "text-foreground/80 hover:text-foreground hover:bg-surface"
                }`}
                style={{ transitionDelay: `${i * 60}ms` }}
              >
                {link.label}
              </Link>
            );
          })}
          <Link
            href="/courses"
            onClick={() => setMenuOpen(false)}
            className="reveal in-view flex items-center gap-2 px-4 py-4 rounded-2xl text-xl font-bold text-foreground/70 hover:text-foreground hover:bg-surface transition-all duration-300 min-h-[60px]"
            style={{ transitionDelay: `${NAV_LINKS.length * 60}ms` }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="11" cy="11" r="7" /><path d="M20 20L16.5 16.5" />
            </svg>
            Search
          </Link>
        </nav>

        {/* Mobile CTA */}
        <div className="px-6 mt-6 grid gap-3">
          {authenticated ? (
            <Button asChild size="lg" className="w-full font-bold text-base bg-accent text-accent-foreground">
              <Link href={dashboardPath("/app/dashboard")} onClick={() => setMenuOpen(false)}>Dashboard</Link>
            </Button>
          ) : (
            <>
              <Button asChild size="lg" className="w-full font-bold text-base bg-accent text-accent-foreground">
                <Link href={dashboardPath("/register")} onClick={() => setMenuOpen(false)}>Abhi start karo — it&apos;s free</Link>
              </Button>
              <Button asChild variant="ghost" size="lg" className="w-full font-semibold text-base">
                <Link href={dashboardPath("/login")} onClick={() => setMenuOpen(false)}>Already have an account? Login</Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
