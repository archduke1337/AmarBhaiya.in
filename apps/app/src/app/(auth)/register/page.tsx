import type { Metadata } from "next";
import { RegisterForm } from "@/components/auth/register-form";
import { sanitizeInternalRedirectPath } from "@amarbhaiya/server/lib/utils/url";

export const metadata: Metadata = { title: "Sign Up" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string }>;
}) {
  const params = await searchParams;
  const redirectPath =
    sanitizeInternalRedirectPath(params.redirect) ?? "/app/dashboard";

  return <RegisterForm redirectPath={redirectPath} />;
}
