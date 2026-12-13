"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import { HeroButton } from "@/components/heroui/hero-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { getPasswordStrength } from "@/lib/utils/password-strength";

export function RegisterForm({ redirectPath }: { redirectPath: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  const loginHref =
    redirectPath === "/app/dashboard"
      ? "/login"
      : `/login?redirect=${encodeURIComponent(redirectPath)}`;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!consent) {
      setError("Please agree to the privacy policy to continue.");
      return;
    }

    setLoading(true);
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ name, email, password, consent }),
    }).catch(() => null);

    if (response?.ok) {
      router.push(redirectPath);
    } else {
      const body = await response?.json().catch(() => null);
      setError(
        typeof body?.error === "string" ? body.error : "Registration failed."
      );
      setLoading(false);
    }
  }

  return (
    <div className="w-full flex flex-col gap-6 animate-fade-in-up">
      <div className="mb-2">
        <h2 className="text-[clamp(2rem,4vw,3rem)] font-normal tracking-[-0.02em] leading-[1.05] mb-3">
          Create account
        </h2>
        <p className="text-foreground/60 text-base font-medium">
          Join thousands of students learning with Bhaiya.
        </p>
      </div>

      {error && (
        <div role="alert" aria-live="polite" className="bg-danger/10 border border-danger/20 text-danger px-4 py-3 rounded-xl text-sm font-semibold">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="register-name" className="text-sm font-semibold text-foreground/70">Full Name</label>
          <Input
            id="register-name"
            required
            placeholder="Your full name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            className="bg-surface shadow-[var(--field-shadow)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="register-email" className="text-sm font-semibold text-foreground/70">Email address</label>
          <Input
            id="register-email"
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
          <label htmlFor="register-password" className="text-sm font-semibold text-foreground/70">Password</label>
          <PasswordInput
            id="register-password"
            required
            placeholder="Min 8 chars, letter, number, symbol"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            className="bg-surface shadow-[var(--field-shadow)]"
          />
          {password.length > 0 && (
            <div className="flex flex-col gap-1.5 px-1 animate-fade-in-up">
              <div
                className="flex gap-1"
                role="progressbar"
                aria-label="Password strength"
                aria-valuemin={0}
                aria-valuemax={5}
                aria-valuenow={strength.score}
                aria-valuetext={strength.label}
              >
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    aria-hidden="true"
                    className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                      i <= strength.score ? strength.color : "bg-border"
                    }`}
                  />
                ))}
              </div>
              <p aria-live="polite" className="text-xs font-semibold px-1" style={{
                color: strength.score <= 1 ? "var(--danger)" : strength.score <= 2 ? "var(--foreground)" : undefined
              }}>
                {strength.label}
              </p>
            </div>
          )}
          {password.length === 0 && (
            <p className="text-xs text-foreground/60 px-2 font-medium">
              At least 8 characters with a letter, number, and special character.
            </p>
          )}
        </div>

        <div className="bg-surface/50 border border-border/40 rounded-xl px-4 py-3 flex items-start gap-3 mt-1">
          <label className="flex items-start gap-3 cursor-pointer">
            <Checkbox
              checked={consent}
              onCheckedChange={(checked) => setConsent(checked === true)}
              className="mt-1 shrink-0"
              aria-label="I agree to the Privacy Policy and Terms of Service"
            />
            <span className="text-sm font-medium text-foreground/80 leading-relaxed block">
              I agree to the{" "}
              <Link href="/privacy" className="text-accent hover:underline font-semibold">
                Privacy Policy
              </Link>{" "}
              and{" "}
              <Link href="/terms" className="text-accent hover:underline font-semibold">
                Terms of Service
              </Link>.
            </span>
          </label>
        </div>

        <HeroButton
          type="submit"
          size="lg"
          isPending={loading}
          isDisabled={loading}
          className="mt-2 w-full font-bold text-base shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_30%,transparent)]"
        >
          {loading ? "Creating account..." : "Create account"}
        </HeroButton>
      </form>

      <p className="mt-4 text-center text-sm font-medium text-foreground/60">
        Already have an account?{" "}
        <Link href={loginHref} className="text-foreground font-bold hover:text-accent transition-colors">
          Sign in
        </Link>
      </p>
    </div>
  );
}
