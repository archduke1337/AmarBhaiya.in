import { NextResponse } from "next/server";
import { z } from "zod";

import { getManageableInstructorUploadTarget } from "@amarbhaiya/server/appwrite/instructor-file-upload";
import { getAuthenticatedManager } from "@amarbhaiya/server/appwrite/api-auth";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { signUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";

export const runtime = "nodejs";

const uploadTokenSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("course-thumbnail"),
    courseId: z.string().trim().min(1),
  }),
  z.object({
    kind: z.literal("standalone-resource"),
    resourceId: z.string().trim().min(1),
  }),
  z.object({
    kind: z.literal("course-resource"),
    resourceId: z.string().trim().min(1),
  }),
]);

export async function POST(request: Request) {
  const rlKey = `${getRateLimitKey(request)}:instructor-upload-token`;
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
  const parsed = uploadTokenSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const target = await getManageableInstructorUploadTarget({
    ...parsed.data,
    userId: authenticated.user.$id,
    role: authenticated.role,
  });

  if (!target) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const jwt = await authenticated.account.createJWT();
    // Binding v1 (ADM-06): token proves this user requested this target;
    // the client-chosen fileId is presented again at complete time.
    const uploadToken = signUploadBinding({
      userId: authenticated.user.$id,
      targetType: parsed.data.kind,
      targetId:
        parsed.data.kind === "course-thumbnail"
          ? parsed.data.courseId
          : parsed.data.resourceId,
    });
    return NextResponse.json({
      jwt: jwt.jwt,
      bucketId: target.bucketId,
      uploadToken,
    });
  } catch (error) {
    console.error("[Instructor Upload Token]", error);
    return NextResponse.json(
      { error: "Failed to create upload token." },
      { status: 500 }
    );
  }
}
