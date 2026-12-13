import { NextResponse } from "next/server";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createSessionClient } from "@amarbhaiya/server/appwrite/server";
import { checkRateLimit, getRateLimitKey } from "@amarbhaiya/server/rate-limiter";
import { signUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rlKey = `${getRateLimitKey(request)}:avatar-upload`;
  const rateLimit = await checkRateLimit(rlKey, 5);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } }
    );
  }

  try {
    const { account } = await createSessionClient();
    const user = await account.get();
    const jwt = await account.createJWT();
    const uploadToken = signUploadBinding({
      userId: user.$id,
      targetType: "avatar",
      targetId: user.$id,
    });

    return NextResponse.json({
      jwt: jwt.jwt,
      bucketId: APPWRITE_CONFIG.buckets.userAvatars,
      uploadToken,
    });
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}
