"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { isActiveEnrollmentRow } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import { recomputeEnrollmentProgress } from "@amarbhaiya/server/appwrite/progress";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { generateCertificatePdf } from "@amarbhaiya/server/certificates/pdf";
import { deleteUploadedFileIfPresent } from "@amarbhaiya/server/uploads/shared";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

/**
 * Result of a certificate issuance attempt (LMS-06).
 * `ok: true` always carries the certificate row id (new or existing).
 * `warning` is set when issuance succeeded but PDF generation/upload
 * failed — the web certificate remains valid (fileId stays empty).
 */
export type IssueCertificateResult =
  | { ok: true; certificateId: string; warning?: string }
  | { ok: false; error: string; certificateId?: string };

// ── Types ───────────────────────────────────────────────────────────────────

export type CertificateItem = {
  id: string;
  courseId: string;
  courseTitle: string;
  issuedAt: string;
  shareUrl: string;
};

// ── Issue Certificate (form-compatible wrapper) ────────────────────────────

export async function issueCertificateAction(
  formData: FormData
): Promise<ActionResult<{ certificateId: string }>> {
  const result = await _issueCertificate(formData);
  if (!result.ok) {
    return actionError(result.error);
  }
  return actionSuccess({ certificateId: result.certificateId });
}

// ── Issue Certificate (Called when course reaches 100% completion) ──────────

async function findExistingCertificateId(
  tablesDB: Awaited<ReturnType<typeof createAdminClient>>["tablesDB"],
  userId: string,
  courseId: string
): Promise<string | null> {
  const existing = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.certificates,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("courseId", [courseId]),
      Query.limit(1),
    ],
  });
  const row = existing.rows[0] as AnyRow | undefined;
  return row?.$id ?? null;
}

export async function _issueCertificate(
  formData: FormData
): Promise<IssueCertificateResult> {
  try {
    const user = await requireAuth();
    const courseId = String(formData.get("courseId") ?? "");
    if (!courseId) {
      return { ok: false, error: "Course ID is required" };
    }

    const { tablesDB, storage } = await createAdminClient();

    // Check if certificate already exists (idempotent issuance)
    try {
      const existingCertificateId = await findExistingCertificateId(
        tablesDB,
        user.$id,
        courseId
      );
      if (existingCertificateId) {
        return { ok: true, certificateId: existingCertificateId };
      }
    } catch {
      // Continue — create path below also handles a 409 race.
    }

    // Verify enrollment exists and is complete. Eligibility is
    // recomputed live from lesson/progress rows (LMS-06), never from
    // the cached enrollment.progress value alone; the recompute also
    // repairs the denormalized enrollment fields as a side effect.
    let enrollmentRow: AnyRow | undefined;
    try {
      const enrollment = await tablesDB.listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.enrollments,
        queries: [
          Query.equal("courseId", [courseId]),
          Query.equal("userId", [user.$id]),
          Query.limit(10),
        ],
      });

      enrollmentRow = enrollment.rows.find((row) =>
        isActiveEnrollmentRow(row as AnyRow)
      ) as AnyRow | undefined;
      if (!enrollmentRow) {
        return { ok: false, error: "No active enrollment found" };
      }

      const recomputed = await recomputeEnrollmentProgress(tablesDB, enrollmentRow);
      if (recomputed.totalLessons === 0 || recomputed.progress < 100) {
        return { ok: false, error: "Course not completed yet" };
      }
    } catch {
      return { ok: false, error: "Failed to verify enrollment" };
    }

    // Get course title for certificate
    let courseTitle = "Course";
    try {
      const course = (await tablesDB.getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.courses,
        rowId: courseId,
      })) as AnyRow;
      courseTitle = String(course.title ?? "Course");
    } catch {
      // Use default title
    }

    // Generate unique certificate ID with verification token.
    // The token is stored, but it is an INTERNAL audit/revocation
    // handle only — it encodes the user id and is never shown on the
    // certificate or used as a public lookup key. Public verification
    // (getCertificateById) relies on the unguessable row id +
    // isPublished instead (see there).
    const certId = ID.unique();
    const verificationToken = `${certId}:${user.$id}:${Date.now()}`;
    const shareUrl = `/certificates/${certId}`;
    const issuedAt = new Date().toISOString();
    const siteBase = (
      process.env.NEXT_PUBLIC_APP_URL || "https://amarbhaiya.in"
    ).replace(/\/+$/, "");
    const verifyUrl = `${siteBase}/certificates/${certId}`;

    try {
      // Create the certificate row first so its id exists for the
      // verification URL printed in the PDF. fileId starts empty and
      // is backfilled after a successful PDF upload below; if the PDF
      // step fails the row is still a valid web certificate.
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.certificates,
        rowId: certId,
        data: {
          userId: user.$id,
          courseId,
          courseTitle,
          userName: user.name,
          issuedAt,
          fileId: "",
          shareUrl,
          verificationToken,
          isPublished: true,
        },
      });

      // Generate + upload the PDF, then point the row at it. A failure
      // here must not fail issuance — log, clean up any orphan upload,
      // and return ok with a warning (web cert remains valid).
      let uploadedFileId = "";
      try {
        const pdfBuffer = generateCertificatePdf({
          studentName: user.name ?? "",
          courseTitle,
          issuedAtISO: issuedAt,
          certificateId: certId,
          verifyUrl,
        });
        const pdfFile = new File(
          [new Uint8Array(pdfBuffer)],
          `certificate-${certId}.pdf`,
          { type: "application/pdf" }
        );
        const uploaded = await storage.createFile({
          bucketId: APPWRITE_CONFIG.buckets.certificates,
          fileId: ID.unique(),
          file: pdfFile,
        });
        uploadedFileId = uploaded.$id;
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.certificates,
          rowId: certId,
          data: { fileId: uploaded.$id },
        });
      } catch (pdfError) {
        if (uploadedFileId) {
          await deleteUploadedFileIfPresent(
            storage,
            APPWRITE_CONFIG.buckets.certificates,
            uploadedFileId,
            "Certificate PDF"
          );
        }
        console.error(
          "[Certificate] PDF generation/upload failed; keeping web certificate",
          pdfError instanceof Error ? pdfError.message : pdfError
        );
        revalidatePath("/app/certificates");
        revalidatePath("/app/courses");
        return {
          ok: true,
          certificateId: certId,
          warning:
            "Certificate issued, but PDF generation failed. Your web certificate is still available.",
        };
      }

      revalidatePath("/app/certificates");
      revalidatePath("/app/courses");
      return { ok: true, certificateId: certId };
    } catch (error) {
      const appwriteError = error as { code?: number };
      if (appwriteError.code === 409) {
        // Lost a concurrent-issuance race (unique user+course row):
        // return the certificate the other request created.
        try {
          const existingCertificateId = await findExistingCertificateId(
            tablesDB,
            user.$id,
            courseId
          );
          if (existingCertificateId) {
            return { ok: true, certificateId: existingCertificateId };
          }
        } catch {
          // Fall through to failure result below.
        }
      }
      const message = error instanceof Error ? error.message : "Failed to issue certificate";
      return { ok: false, error: message };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Unexpected error",
    };
  }
}

// ── Get User Certificates ───────────────────────────────────────────────────

export async function getUserCertificates(
): Promise<CertificateItem[]> {
  const user = await requireAuth();
  const { tablesDB } = await createAdminClient();

  try {
    const rows = await listAllRows<AnyRow>(
      tablesDB,
      APPWRITE_CONFIG.tables.certificates,
      [Query.equal("userId", [user.$id]), Query.orderDesc("$createdAt")]
    );

    return rows.map((r) => {
      const row = r as AnyRow;
      return {
        id: row.$id,
        courseId: String(row.courseId ?? ""),
        courseTitle: String(row.courseTitle ?? "Course"),
        issuedAt: String(row.issuedAt ?? ""),
        shareUrl: String(row.shareUrl ?? ""),
      };
    });
  } catch {
    return [];
  }
}

// ── Get Certificate by ID (public) ──────────────────────────────────────────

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
