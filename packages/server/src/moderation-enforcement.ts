import "server-only";

import { Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

// ── Community Moderation Enforcement (ADM-03) ────────────────────────────────
// A user with an active (unreverted) `mute` / `timeout` moderation action is
// blocked from creating forum threads/replies until the duration elapses.
// Duration strings are stored on the moderation row like "30m", "1h", "24h",
// "7d" (or "30 minutes" etc.); an empty duration means permanent for mute
// (and is treated as permanent for timeouts, which are always issued with
// an explicit duration by the moderation form).

const DURATION_UNIT_MS: Record<string, number> = {
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
};

/** Returns duration in ms, or null for empty/permanent/unparseable values. */
export function parseModerationDurationMs(duration: string): number | null {
  const trimmed = duration.trim().toLowerCase();
  if (!trimmed) return null;

  const match = /^(\d+)\s*([a-z]+)$/.exec(trimmed);
  if (!match) return null;

  const amount = Number.parseInt(match[1], 10);
  const unitMs = DURATION_UNIT_MS[match[2]];
  if (!Number.isFinite(amount) || amount <= 0 || !unitMs) return null;

  return amount * unitMs;
}

function isModerationActionActive(row: AnyRow, now: number): boolean {
  if (row.revertedBy || row.revertedAt) return false;

  const createdAtRaw = String(row.createdAt ?? row.$createdAt ?? "");
  const createdAt = new Date(createdAtRaw).getTime();
  if (Number.isNaN(createdAt)) return false;

  const durationMs = parseModerationDurationMs(String(row.duration ?? ""));
  // Empty/unparseable duration = permanent mute/timeout.
  if (durationMs === null) return true;

  return createdAt + durationMs > now;
}

/**
 * Returns a user-facing block message when the user is muted / on timeout,
 * or null when they may post. Lookup failures fail open (return null) so a
 * moderation-table outage does not lock every user out of the community;
 * the failure is logged.
 */
export async function getActiveModerationBlock(
  userId: string
): Promise<string | null> {
  try {
    const { tablesDB } = await createAdminClient();
    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.moderationActions,
      queries: [
        Query.equal("targetUserId", [userId]),
        Query.equal("action", ["mute", "timeout"]),
        Query.orderDesc("$createdAt"),
        Query.limit(20),
      ],
    });

    const now = Date.now();
    for (const row of result.rows as AnyRow[]) {
      if (!isModerationActionActive(row, now)) continue;
      return String(row.action) === "timeout"
        ? "You are currently on a timeout and cannot post in the community."
        : "You are currently muted and cannot post in the community.";
    }

    return null;
  } catch (error) {
    console.error(
      "[Moderation] Failed to check active mute/timeout:",
      error instanceof Error ? error.message : error
    );
    return null;
  }
}
