// Pure utility functions — NOT server actions.
// These are synchronous helpers that can run anywhere (server components, client, etc.)

import type { Role } from "@amarbhaiya/server/lib/utils/constants";

interface AppwriteUserLike {
  labels?: string[];
  status?: unknown;
}

// ── Suspended Account Check (AUTH-01) ────────────────────────────────────────
// Appwrite sets `status === false` for blocked/suspended users. A suspended
// user must be treated as unauthenticated everywhere (RSC, API, proxy).

export function isSuspended(user: AppwriteUserLike | null | undefined): boolean {
  return Boolean(user) && user?.status === false;
}

// ── Get User Role ──────────────────────────────────────────────────────────
// Priority: admin > instructor > moderator > student

export function getUserRole(user: AppwriteUserLike | null): Role {
  if (!user) return "student";
  const labels = user.labels || [];
  if (labels.includes("admin")) return "admin";
  if (labels.includes("instructor")) return "instructor";
  if (labels.includes("moderator")) return "moderator";
  return "student";
}

// ── Check if User Has Role ──────────────────────────────────────────────────

export function hasRole(user: AppwriteUserLike | null, role: Role): boolean {
  if (!user) return false;
  return (user.labels || []).includes(role);
}
