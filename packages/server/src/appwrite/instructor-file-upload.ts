import { revalidatePath } from "next/cache";

import {
  userCanManageCourse,
  userCanManageCourseResource,
  userCanManageResource,
} from "@amarbhaiya/server/appwrite/access";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import {
  COURSE_RESOURCE_ALLOWED_MIMES,
  COURSE_THUMBNAIL_ALLOWED_MIMES,
  STANDALONE_RESOURCE_ALLOWED_MIMES,
  type InstructorUploadKind,
  INSTRUCTOR_UPLOAD_BUCKETS,
  getInstructorUploadMaxBytes,
  getUploadFileExtension,
  isAllowedInstructorUploadExtension,
} from "@amarbhaiya/server/uploads/instructor-file";
import { deleteUploadedFileIfPresent } from "@amarbhaiya/server/uploads/shared";
import { verifyUploadBinding } from "@amarbhaiya/server/uploads/upload-signature";
import { validateStoredAppwriteFileSignature } from "@amarbhaiya/server/appwrite/file-signature";
import type { Role } from "@amarbhaiya/server/lib/utils/constants";

type UploadTargetInput = {
  kind: InstructorUploadKind;
  userId: string;
  role: Role;
  courseId?: string;
  resourceId?: string;
};

type FinalizeInstructorUploadInput = UploadTargetInput & {
  uploadedFileId: string;
  // ADM-06: present on the direct-upload complete route; verified here as
  // defense-in-depth. Absent on the server-action upload path, which
  // uploads the file itself and needs no binding token.
  uploadToken?: string;
};

type FinalizeInstructorUploadResult =
  | { success: true }
  | { success: false; status: number; error: string };

function getCourseThumbnailFileId(course: Record<string, unknown>): string {
  return String(course.thumbnailFileId ?? course.thumbnailId ?? "");
}

function getAllowedMimesForInstructorUpload(
  kind: InstructorUploadKind
): readonly string[] {
  if (kind === "course-thumbnail") {
    return COURSE_THUMBNAIL_ALLOWED_MIMES;
  }

  if (kind === "standalone-resource") {
    return STANDALONE_RESOURCE_ALLOWED_MIMES;
  }

  return COURSE_RESOURCE_ALLOWED_MIMES;
}

export async function getManageableInstructorUploadTarget(
  input: UploadTargetInput
): Promise<{ bucketId: string } | null> {
  const { kind, userId, role, courseId, resourceId } = input;

  if (kind === "course-thumbnail") {
    if (!courseId) {
      return null;
    }

    const course = await userCanManageCourse(courseId, role, userId);
    return course
      ? { bucketId: INSTRUCTOR_UPLOAD_BUCKETS["course-thumbnail"] }
      : null;
  }

  if (kind === "standalone-resource") {
    if (!resourceId) {
      return null;
    }

    const resource = await userCanManageResource(resourceId, role, userId);
    return resource
      ? { bucketId: INSTRUCTOR_UPLOAD_BUCKETS["standalone-resource"] }
      : null;
  }

  if (!resourceId) {
    return null;
  }

  const resourceContext = await userCanManageCourseResource(resourceId, role, userId);
  return resourceContext
    ? { bucketId: INSTRUCTOR_UPLOAD_BUCKETS["course-resource"] }
    : null;
}

export async function finalizeInstructorUpload(
  input: FinalizeInstructorUploadInput
): Promise<FinalizeInstructorUploadResult> {
  const { kind, uploadedFileId, userId, role, courseId, resourceId, uploadToken } = input;

  if (uploadToken !== undefined) {
    const bindingTargetId =
      kind === "course-thumbnail" ? courseId ?? "" : resourceId ?? "";
    if (
      !verifyUploadBinding(uploadToken, {
        userId,
        targetType: kind,
        targetId: bindingTargetId,
      })
    ) {
      return { success: false, status: 403, error: "Invalid or expired upload token." };
    }
  }

  const bucketId = INSTRUCTOR_UPLOAD_BUCKETS[kind];
  const { storage, tablesDB } = await createAdminClient();

  const uploadedFile = await storage
    .getFile({
      bucketId,
      fileId: uploadedFileId,
    })
    .catch(() => null);

  if (!uploadedFile) {
    return { success: false, status: 404, error: "Uploaded file not found." };
  }

  const extension = getUploadFileExtension(String(uploadedFile.name ?? ""));
  if (!isAllowedInstructorUploadExtension(kind, extension)) {
    await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
    return { success: false, status: 400, error: "Unsupported file format." };
  }

  const hasValidSignature = await validateStoredAppwriteFileSignature({
    bucketId,
    fileId: uploadedFileId,
    fileName: String(uploadedFile.name ?? ""),
    allowedMimes: getAllowedMimesForInstructorUpload(kind),
  });

  if (!hasValidSignature) {
    await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
    return {
      success: false,
      status: 400,
      error: "Uploaded file content does not match the allowed file type.",
    };
  }

  const maxBytes = getInstructorUploadMaxBytes(kind);
  const fileSize = Number((uploadedFile as { sizeOriginal?: number }).sizeOriginal ?? (uploadedFile as { size?: number }).size ?? 0);
  if (fileSize > maxBytes) {
    await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
    return { success: false, status: 400, error: `File too large. Max ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  if (kind === "course-thumbnail") {
    if (!courseId) {
      return { success: false, status: 400, error: "Missing courseId." };
    }

    const course = await userCanManageCourse(courseId, role, userId);
    if (!course) {
      await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
      return { success: false, status: 403, error: "Forbidden" };
    }

    const previousThumbnailId = getCourseThumbnailFileId(course);

    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.courses,
        rowId: courseId,
        data: {
          thumbnailId: uploadedFileId,
          thumbnailFileId: uploadedFileId,
        },
      });
    } catch {
      try {
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.courses,
          rowId: courseId,
          data: { thumbnailId: uploadedFileId },
        });
      } catch (error) {
        console.error("[InstructorUpload] Failed to attach uploaded thumbnail:", error);
        await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
        return {
          success: false,
          status: 500,
          error: "Failed to attach uploaded thumbnail.",
        };
      }
    }

    if (previousThumbnailId && previousThumbnailId !== uploadedFileId) {
      await deleteUploadedFileIfPresent(storage, bucketId, previousThumbnailId, "InstructorUpload");
    }

    revalidatePath("/instructor");
    revalidatePath("/instructor/courses");
    revalidatePath(`/instructor/courses/${courseId}`);
    revalidatePath("/courses");
    if (typeof course.slug === "string" && course.slug) {
      revalidatePath(`/courses/${course.slug}`);
    }

    return { success: true };
  }

  if (kind === "standalone-resource") {
    if (!resourceId) {
      return { success: false, status: 400, error: "Missing resourceId." };
    }

    const resource = await userCanManageResource(resourceId, role, userId);
    if (!resource) {
      await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
      return { success: false, status: 403, error: "Forbidden" };
    }

    const previousFileId = String(resource.fileId ?? "");

    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.standaloneResources,
        rowId: resourceId,
        data: { fileId: uploadedFileId },
      });
    } catch (error) {
      console.error("[InstructorUpload] Failed to attach uploaded resource file:", error);
      await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
      return {
        success: false,
        status: 500,
        error: "Failed to attach uploaded resource file.",
      };
    }

    if (previousFileId && previousFileId !== uploadedFileId) {
      await deleteUploadedFileIfPresent(storage, bucketId, previousFileId, "InstructorUpload");
    }

    revalidatePath("/instructor/resources");
    return { success: true };
  }

  if (kind === "course-resource") {
    if (!resourceId) {
      return { success: false, status: 400, error: "Missing resourceId." };
    }

    const resourceContext = await userCanManageCourseResource(resourceId, role, userId);
    if (!resourceContext) {
      await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
      return { success: false, status: 403, error: "Forbidden" };
    }

    const previousFileId = String(resourceContext.resource.fileId ?? "");

    try {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.resources,
        rowId: resourceId,
        data: { fileId: uploadedFileId },
      });
    } catch (error) {
      console.error(
        "[InstructorUpload] Failed to attach uploaded course resource file:",
        error
      );
      await deleteUploadedFileIfPresent(storage, bucketId, uploadedFileId, "InstructorUpload");
      return {
        success: false,
        status: 500,
        error: "Failed to attach uploaded course resource file.",
      };
    }

    if (previousFileId && previousFileId !== uploadedFileId) {
      await deleteUploadedFileIfPresent(storage, bucketId, previousFileId, "InstructorUpload");
    }

    revalidatePath("/instructor/resources");
    revalidatePath(`/instructor/courses/${resourceContext.course.$id}/curriculum`);
    revalidatePath(`/app/learn/${resourceContext.course.$id}/${resourceContext.lesson.$id}`);

    return { success: true };
  }

  return { success: false, status: 400, error: "Unsupported upload kind." };
}
