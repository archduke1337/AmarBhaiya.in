import { Query } from "node-appwrite";
import { NextResponse } from "next/server";

import { getApiUser } from "@amarbhaiya/server/appwrite/api-auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { proxyAppwriteBucketFile } from "@amarbhaiya/server/appwrite/file-proxy";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ resourceId: string }> }
) {
  const user = await getApiUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { resourceId } = await context.params;
  const { tablesDB } = await createAdminClient();

  const resource = (await tablesDB
    .getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.standaloneResources,
      rowId: resourceId,
    })
    .catch(() => null)) as AnyRow | null;

  if (!resource || resource.isPublished === false) {
    return NextResponse.json({ error: "Resource not found" }, { status: 404 });
  }

  const fileId = String(resource.fileId ?? "");
  if (!fileId) {
    return NextResponse.json({ error: "Resource file not found" }, { status: 404 });
  }

  // LMS-11: paid resources require a completed resource_purchases row
  // for this user; otherwise refuse so file URLs never leak.
  if (String(resource.accessModel ?? "free") === "paid") {
    const purchases = await tablesDB
      .listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.resourcePurchases,
        queries: [
          Query.equal("userId", [user.$id]),
          Query.equal("resourceId", [resourceId]),
          Query.equal("status", ["completed"]),
          Query.limit(1),
        ],
      })
      .catch(() => null);
    if (!purchases || purchases.total === 0) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const shouldDownload = new URL(request.url).searchParams.get("download") === "1";

  return proxyAppwriteBucketFile({
    request,
    bucketId: APPWRITE_CONFIG.buckets.resourceFiles,
    fileId,
    mode: shouldDownload ? "download" : "view",
  });
}