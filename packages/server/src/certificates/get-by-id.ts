import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

/**
 * Public certificate lookup by row id (used by apps/site's verification
 * page). Extracted from apps/app's certificate actions so the public site
 * does not need the issuance actions. Keep in sync with
 * apps/app/src/server/actions/certificate.ts getCertificateById.
 */
export async function getCertificateById(certId: string): Promise<{
  userName: string;
  courseTitle: string;
  issuedAt: string;
  /** Certificates bucket file id; "" when no PDF was generated. */
  fileId: string;
} | null> {
  const { tablesDB } = await createAdminClient();

  try {
    const cert = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.certificates,
      rowId: certId,
    })) as AnyRow;

    // Public lookup relies on the row existing and being published.
    // `verificationToken` remains stored on the row but is internal
    // only: it encodes the user id, is never printed on the
    // certificate, and must not become a user-facing lookup key.
    // The unguessable row id itself is the public handle (LMS-09).
    if (cert.isPublished === false) {
      return null;
    }

    return {
      userName: String(cert.userName ?? "Student"),
      courseTitle: String(cert.courseTitle ?? "Course"),
      issuedAt: String(cert.issuedAt ?? ""),
      fileId: String(cert.fileId ?? ""),
    };
  } catch {
    return null;
  }
}
