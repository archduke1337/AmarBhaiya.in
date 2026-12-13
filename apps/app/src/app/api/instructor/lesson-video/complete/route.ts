import { NextResponse } from "next/server";
import { z } from "zod";

import { finalizeLessonVideoUpload } from "@amarbhaiya/server/appwrite/lesson-video-upload";
import { getAuthenticatedManager } from "@amarbhaiya/server/appwrite/api-auth";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { verifyUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";

export const runtime = "nodejs";

const completeLessonVideoSchema = z.object({
  courseId: z.string().trim().min(1),
  lessonId: z.string().trim().min(1),
  fileId: z.string().trim().min(1),
  uploadToken: z.string().trim().min(1),
});

export async function POST(request: Request) {
  const rlKey = `${getRateLimitKey(request)}:lesson-video-complete`;
  const rateLimit = await checkRateLimit(rlKey, 10);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  const authenticated = await getAuthenticatedManager();
  if (!authenticated) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (authenticated.role !== "admin" && authenticated.role !== "instructor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const json = await request.json().catch(() => null);
  const parsed = completeLessonVideoSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  if (
    !verifyUploadBinding(parsed.data.uploadToken, {
      userId: authenticated.user.$id,
      targetType: "lesson-video",
      targetId: `${parsed.data.courseId}:${parsed.data.lessonId}`,
    })
  ) {
    return NextResponse.json(
      { error: "Invalid or expired upload token." },
      { status: 403 }
    );
  }

  const result = await finalizeLessonVideoUpload({
    courseId: parsed.data.courseId,
    lessonId: parsed.data.lessonId,
    uploadedFileId: parsed.data.fileId,
    userId: authenticated.user.$id,
    role: authenticated.role,
  });

  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ success: true });
}
