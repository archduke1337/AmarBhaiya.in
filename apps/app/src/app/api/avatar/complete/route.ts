import { NextResponse } from "next/server";
import { z } from "zod";
import { revalidatePath } from "next/cache";

import { validateStoredAppwriteFileSignature } from "@amarbhaiya/server/appwrite/file-signature";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient, createSessionClient } from "@amarbhaiya/server/appwrite/server";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import {
  AVATAR_ALLOWED_EXTENSIONS,
  AVATAR_ALLOWED_MIMES,
  AVATAR_MAX_BYTES,
  getAvatarFileExtension,
} from "@amarbhaiya/server/uploads/avatar";
import { deleteUploadedFileIfPresent } from "@amarbhaiya/server/uploads/shared";
import { verifyUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";

export const runtime = "nodejs";

const completeAvatarSchema = z.object({
  fileId: z.string().trim().min(1),
  uploadToken: z.string().trim().min(1),
});



export async function POST(request: Request) {
  const rlKey = `${getRateLimitKey(request)}:avatar-complete`;
  const rateLimit = await checkRateLimit(rlKey, 5);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = completeAvatarSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    const { account } = await createSessionClient();
    const sessionUser = await account.get();

    if (
      !verifyUploadBinding(parsed.data.uploadToken, {
        userId: sessionUser.$id,
        targetType: "avatar",
        targetId: sessionUser.$id,
      })
    ) {
      return NextResponse.json(
        { error: "Invalid or expired upload token." },
        { status: 403 }
      );
    }

    const { storage } = await createAdminClient();

    const uploadedFile = await storage
      .getFile({
        bucketId: APPWRITE_CONFIG.buckets.userAvatars,
        fileId: parsed.data.fileId,
      })
      .catch(() => null);

    if (!uploadedFile) {
      return NextResponse.json({ error: "Uploaded avatar not found." }, { status: 404 });
    }

    // Ownership check FIRST (AUTH F-13): never touch/delete a file until
    // the caller proves ownership. Files with no permissions cannot be
    // attributed to the caller, and `role:all` (world-readable) proves
    // nothing — require a permission naming this user (`user:<id>`) or the
    // authenticated-users role (`users`). Note: do not delete the file on
    // failure — it may belong to someone else.
    const perms = (uploadedFile as { $permissions?: string[] }).$permissions ?? [];
    const hasOwnership = perms.some(
      (p) => p.includes(`user:${sessionUser.$id}`) || p.includes("users")
    );
    if (perms.length === 0 || !hasOwnership) {
      return NextResponse.json({ error: "You can only use files you uploaded." }, { status: 403 });
    }

    // Size check (2MB) — JWT pipeline has no server-side limit, enforce here
    const fileSize = Number((uploadedFile as { sizeOriginal?: number }).sizeOriginal ?? (uploadedFile as { size?: number }).size ?? 0);
    if (fileSize > AVATAR_MAX_BYTES) {
      await deleteUploadedFileIfPresent(storage, APPWRITE_CONFIG.buckets.userAvatars, parsed.data.fileId, "AvatarUpload");
      return NextResponse.json({ error: "Avatar too large. Max 2MB." }, { status: 400 });
    }

    const extension = getAvatarFileExtension(String(uploadedFile.name ?? ""));
    if (!AVATAR_ALLOWED_EXTENSIONS.includes(extension as (typeof AVATAR_ALLOWED_EXTENSIONS)[number])) {
      await deleteUploadedFileIfPresent(storage, APPWRITE_CONFIG.buckets.userAvatars, parsed.data.fileId, "AvatarUpload");
      return NextResponse.json({ error: "Unsupported avatar format." }, { status: 400 });
    }

    const validSignature = await validateStoredAppwriteFileSignature({
      bucketId: APPWRITE_CONFIG.buckets.userAvatars,
      fileId: parsed.data.fileId,
      fileName: String(uploadedFile.name ?? ""),
      allowedMimes: [...AVATAR_ALLOWED_MIMES],
    });
    if (!validSignature) {
      await deleteUploadedFileIfPresent(storage, APPWRITE_CONFIG.buckets.userAvatars, parsed.data.fileId, "AvatarUpload");
      return NextResponse.json(
        { error: "Uploaded avatar content does not match the allowed file type." },
        { status: 400 }
      );
    }

    const previousAvatarFileId = String(sessionUser.prefs?.avatarFileId ?? "");

    try {
      await account.updatePrefs({
        prefs: {
          ...sessionUser.prefs,
          avatarFileId: parsed.data.fileId,
        },
      });
    } catch {
      await deleteUploadedFileIfPresent(storage, APPWRITE_CONFIG.buckets.userAvatars, parsed.data.fileId, "AvatarUpload");
      return NextResponse.json(
        { error: "Failed to attach uploaded avatar." },
        { status: 500 }
      );
    }

    if (previousAvatarFileId && previousAvatarFileId !== parsed.data.fileId) {
      await deleteUploadedFileIfPresent(storage, APPWRITE_CONFIG.buckets.userAvatars, previousAvatarFileId, "AvatarUpload");
    }

    revalidatePath("/app/dashboard");
    revalidatePath("/app/profile/edit");
    revalidatePath(`/app/profile/${sessionUser.$id}`);

    return NextResponse.json({ success: true });
  } catch (error) {
    // Distinguish auth failures (401) from server errors (500)
    const msg = error instanceof Error ? error.message : "";
    if (msg.toLowerCase().includes("unauthorized") || msg.toLowerCase().includes("session")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[Avatar Complete] unexpected error", error);
    return NextResponse.json({ error: "Failed to complete avatar upload." }, { status: 500 });
  }
}
