"use server";

import { redirect } from "next/navigation";
import { createSessionClient, createAdminClient } from "./server";
import type { Role } from "@amarbhaiya/server/lib/utils/constants";
import { getUserRole, isSuspended } from "./auth-utils";
import { writeAuditLog } from "@amarbhaiya/server/audit";

// ── Types ───────────────────────────────────────────────────────────────────

export interface AppwriteUser {
  $id: string;
  $createdAt: string;
  $updatedAt: string;
  name: string;
  email: string;
  phone: string;
  labels: string[];
  status: boolean;
  emailVerification: boolean;
  phoneVerification: boolean;
  prefs: Record<string, unknown>;
}

// ── Get Logged In User ──────────────────────────────────────────────────────

export async function getLoggedInUser(): Promise<AppwriteUser | null> {
  try {
    const { account } = await createSessionClient();
    const sessionUser = (await account.get()) as unknown as AppwriteUser;

    try {
      const { users } = await createAdminClient();
      const adminUser = await users.get({ userId: sessionUser.$id });

      return {
        ...sessionUser,
        labels: Array.isArray(adminUser.labels) ? adminUser.labels : sessionUser.labels,
        status:
          typeof adminUser.status === "boolean" ? adminUser.status : sessionUser.status,
        name: adminUser.name || sessionUser.name,
        email: adminUser.email || sessionUser.email,
      };
    } catch {
      // Fail-closed (AUTH-05): if the authoritative admin lookup fails we
      // cannot trust session labels/status — treat as unauthenticated
      // instead of falling back to the session-only user.
      return null;
    }
  } catch {
    return null;
  }
}

// ── Require Authentication ──────────────────────────────────────────────────

export async function requireAuth(): Promise<AppwriteUser> {
  const user = await getLoggedInUser();
  if (!user) {
    redirect("/login");
  }
  // Suspended accounts (status === false) are treated as unauthenticated.
  if (isSuspended(user)) {
    redirect("/login?error=account_suspended");
  }
  return user;
}

// ── Require Specific Role ───────────────────────────────────────────────────

export async function requireRole(
  allowedRoles: Role[]
): Promise<{ user: AppwriteUser; role: Role }> {
  const user = await requireAuth();
  const role = getUserRole(user);
  if (!allowedRoles.includes(role)) {
    redirect("/app/dashboard");
  }
  return { user, role };
}

// ── Assign Role (Admin only) ────────────────────────────────────────────────

export async function assignRole(userId: string, role: Role): Promise<void> {
  // Verify the caller is an admin before performing privileged operations
  const { user: caller } = await requireRole(["admin"]);

  const { users } = await createAdminClient();
  const user = await users.get({ userId });
  const currentLabels = user.labels || [];

  // Remove existing role labels and add new one
  const roleLabels: string[] = ["admin", "instructor", "moderator", "student"];
  const cleanedLabels = currentLabels.filter(
    (l: string) => !roleLabels.includes(l)
  );
  cleanedLabels.push(role);

  await users.updateLabels({ userId, labels: cleanedLabels });

  await writeAuditLog({
    actorId: caller.$id,
    actorName: caller.name,
    action: "user.role_assigned",
    entity: "user",
    entityId: userId,
    metadata: { role },
  });
}
