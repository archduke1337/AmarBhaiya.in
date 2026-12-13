import { NextResponse } from "next/server";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { proxyAppwriteBucketFile } from "@amarbhaiya/server/appwrite/file-proxy";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

export const runtime = "nodejs";

/**
 * Public certificate PDF download.
 *
 * Certificates are publicly verifiable by their unguessable row id —
 * the same gate as the web verification page — so no session is
 * required here. The certificates bucket itself is admin-only, making
 * this route (published row + fileId present) the only public entry
 * point to the stored PDF. Everything else is a 404.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { tablesDB } = await createAdminClient();

  const cert = (await tablesDB
    .getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.certificates,
      rowId: id,
    })
    .catch(() => null)) as AnyRow | null;

  if (!cert || cert.isPublished === false) {
    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  }

  const fileId = String(cert.fileId ?? "");
  if (!fileId) {
    return NextResponse.json({ error: "Certificate PDF not found" }, { status: 404 });
  }

  const proxied = await proxyAppwriteBucketFile({
    request,
    bucketId: APPWRITE_CONFIG.buckets.certificates,
    fileId,
    mode: "view",
  });

  if (!proxied.ok && proxied.status !== 206) {
    return proxied;
  }

  const headers = new Headers(proxied.headers);
  headers.set("Content-Type", "application/pdf");
  headers.set(
    "Content-Disposition",
    `attachment; filename="certificate-${id}.pdf"`
  );

  return new Response(proxied.body, {
    status: proxied.status,
    headers,
  });
}
