"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { HeroButton } from "@/components/heroui/hero-ui";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";

export function LoginForm({ redirectPath }: { redirectPath: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const registerHref =
    redirectPath === "/app/dashboard"
      ? "/register"
      : `/register?redirect=${encodeURIComponent(redirectPath)}`;
  const forgotPasswordHref =
    redirectPath === "/app/dashboard"
      ? "/forgot-password"
      : `/forgot-password?redirect=${encodeURIComponent(redirectPath)}`;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    }).catch(() => null);

    if (response?.ok) {
      router.push(redirectPath);
      return;
    } else {
      const body = await response?.json().catch(() => null);
      setError(
        typeof body?.error === "string" ? body.error : "Login failed."
      );
      setLoading(false);
    }
  }

  return (
    <div className="w-full flex flex-col gap-6 animate-fade-in-up">
      <div className="mb-2">
        <h2 className="text-[clamp(2rem,4vw,3rem)] font-normal tracking-[-0.02em] leading-[1.05] mb-3">
          Welcome back
        </h2>
        <p className="text-foreground/60 text-base font-medium">
          Enter your credentials to continue to your workspace.
        </p>
      </div>

      {error && (
        <div role="alert" aria-live="polite" className="bg-danger/10 border border-danger/20 text-danger px-4 py-3 rounded-xl text-sm font-semibold">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="login-email" className="text-sm font-semibold text-foreground/70">Email address</label>
          <Input
            id="login-email"
            required
            placeholder="you@example.com"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            className="bg-surface shadow-[var(--field-shadow)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="text-sm font-semibold text-foreground/70">Password</label>
            <Link
              href={forgotPasswordHref}
              className="text-xs font-bold uppercase tracking-[0.1em] text-accent hover:text-accent-foreground transition-colors"
            >
              Forgot?
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            required
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="bg-surface shadow-[var(--field-shadow)]"
          />
        </div>

        <HeroButton
          type="submit"
          size="lg"
          isPending={loading}
          isDisabled={loading}
          className="mt-2 w-full font-bold text-base shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_30%,transparent)]"
        >
          {loading ? "Signing in..." : "Sign in"}
        </HeroButton>
      </form>

      <p className="mt-4 text-center text-sm font-medium text-foreground/60">
        Don&apos;t have an account?{" "}
        <Link href={registerHref} className="text-foreground font-bold hover:text-accent transition-colors">
          Create one
        </Link>
      </p>
    </div>
  );
}
