"use server";

import { ID, Query } from "node-appwrite";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";

import { requireRole } from "@amarbhaiya/server/appwrite/auth";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { getBlogDetailPaths } from "@/lib/utils/cache-paths";
import { slugify } from "@/lib/utils/format";
import { listAllRows } from "@amarbhaiya/server/appwrite/row-pagination";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { revalidateEach } from "@/lib/utils/revalidate";
import { parseBoolean, parseInteger } from "@/lib/utils/form-parsers";
import { writeAuditLog } from "@amarbhaiya/server/audit";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

const upsertSiteCopySchema = z.object({
  key: z.string().trim().min(3),
  title: z.string().trim().optional(),
  body: z.string().trim().optional(),
  payload: z.string().trim().optional(),
  isPublished: z.boolean(),
});

const createBlogPostSchema = z.object({
  title: z.string().trim().min(6),
  slug: z.string().trim().optional(),
  excerpt: z.string().trim().min(12),
  category: z.string().trim().min(2),
  authorName: z.string().trim().optional(),
  publishedAt: z.string().trim().optional(),
  readMinutes: z.number().int().min(1).default(5),
  content: z.string().trim().min(24),
  isPublished: z.boolean(),
});

function normalizeDateTime(value: string | undefined): string {
  if (!value) {
    return new Date().toISOString();
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }

  return parsed.toISOString();
}

function normalizeJsonPayload(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return "";
  }

  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

function revalidateHomeContentPaths(): void {
  revalidatePath("/");
  revalidatePath("/courses");
  revalidatePath("/api/content/home");
  // Bust unstable_cache for homepage (cachedHomePage uses tag "public-home")
  revalidateTag("public-home", "max");
  revalidateTag("public-courses", "max");
  // PERF-02: getPublicBlogPageData now uses cachedBlogPage ("public-blog")
  revalidateTag("public-blog", "max");
}

export async function upsertSiteCopyAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const parsed = upsertSiteCopySchema.safeParse({
    key: String(formData.get("key") ?? ""),
    title: String(formData.get("title") ?? "") || undefined,
    body: String(formData.get("body") ?? "") || undefined,
    payload: String(formData.get("payload") ?? "") || undefined,
    isPublished: parseBoolean(formData.get("isPublished"), true),
  });

  if (!parsed.success) {
    return actionError("Invalid input: key (min 3 chars) is required");
  }

  const normalizedPayload = normalizeJsonPayload(parsed.data.payload);
  if (normalizedPayload === null) {
    return actionError("Invalid JSON payload submitted for site copy");
  }

  const { tablesDB } = await createAdminClient();
  const now = new Date().toISOString();

  const existing = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.siteCopy,
    queries: [Query.equal("key", [parsed.data.key]), Query.limit(1)],
  });

  const row = existing.rows[0] as { $id: string } | undefined;
  let siteCopyRowId = row?.$id ?? "";

  if (row) {
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.siteCopy,
      rowId: row.$id,
      data: {
        title: parsed.data.title,
        body: parsed.data.body,
        payload: normalizedPayload,
        updatedAt: now,
        isPublished: parsed.data.isPublished,
      },
    });
  } else {
    const createdRow = await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.siteCopy,
      rowId: ID.unique(),
      data: {
        key: parsed.data.key,
        title: parsed.data.title,
        body: parsed.data.body,
        payload: normalizedPayload,
        updatedAt: now,
        isPublished: parsed.data.isPublished,
      },
    });
    siteCopyRowId = createdRow.$id;
  }

  await writeAuditLog({
    actorId: caller.$id,
    actorName: caller.name,
    action: "site_copy.upserted",
    entity: "site_copy",
    entityId: siteCopyRowId || parsed.data.key,
    metadata: { key: parsed.data.key, isPublished: parsed.data.isPublished },
  });

  revalidateHomeContentPaths();
  revalidatePath("/about");
  revalidatePath("/contact");
  revalidatePath("/blog");
  revalidatePath("/admin/marketing");

  return actionSuccess();
}

export async function createBlogPostAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const parsed = createBlogPostSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    slug: String(formData.get("slug") ?? "") || undefined,
    excerpt: String(formData.get("excerpt") ?? ""),
    category: String(formData.get("category") ?? ""),
    authorName: String(formData.get("authorName") ?? "") || undefined,
    publishedAt: String(formData.get("publishedAt") ?? "") || undefined,
    readMinutes: parseInteger(formData.get("readMinutes"), 5),
    content: String(formData.get("content") ?? ""),
    isPublished: parseBoolean(formData.get("isPublished"), true),
  });

  if (!parsed.success) {
    return actionError("Invalid input: name is required (min 2 characters)");
  }

  const { tablesDB } = await createAdminClient();
  const baseSlug = slugify(parsed.data.slug || parsed.data.title) || `post-${Date.now()}`;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt}`;

    try {
      const createdPost = await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.blogPosts,
        rowId: ID.unique(),
        data: {
          slug,
          title: parsed.data.title,
          excerpt: parsed.data.excerpt,
          category: parsed.data.category,
          authorName: parsed.data.authorName || "Team",
          publishedAt: normalizeDateTime(parsed.data.publishedAt),
          readMinutes: parsed.data.readMinutes,
          content: parsed.data.content,
          isPublished: parsed.data.isPublished,
        },
      });

      await writeAuditLog({
        actorId: caller.$id,
        actorName: caller.name,
        action: "blog.created",
        entity: "blog_post",
        entityId: createdPost.$id,
        metadata: { slug },
      });

      revalidateHomeContentPaths();
      revalidatePath("/blog");
      revalidatePath("/admin/marketing");
      revalidateEach(getBlogDetailPaths(slug));
      return actionSuccess();
    } catch (error) {
      const appwriteError = error as { code?: number };
      if (appwriteError.code !== 409) {
        throw error;
      }
    }
  }
  return actionError("Failed to create blog post: slug conflict after multiple attempts");
}

// ── Update Blog Post ──────────────────────────────────────────────────────

export async function updateBlogPostAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const postId = String(formData.get("postId") ?? "");
  if (!postId) {
    return actionError("Invalid input: postId is required");
  }
  const { tablesDB } = await createAdminClient();
  const existingPost = (await tablesDB.getRow({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.blogPosts,
    rowId: postId,
  }).catch(() => null)) as AnyRow | null;
  if (!existingPost) {
    return actionError("Blog post not found");
  }
  // ADM-09: validate provided fields with the partial create schema.
  // Only non-empty provided fields participate (blank form fields mean
  // "leave unchanged", matching the previous behaviour).
  const updateBlogPostSchema = createBlogPostSchema.partial();
  const candidate: Record<string, unknown> = {};
  const providedString = (field: string): string =>
    String(formData.get(field) ?? "").trim();
  if (providedString("title")) candidate.title = providedString("title");
  if (providedString("slug")) candidate.slug = providedString("slug");
  if (providedString("excerpt")) candidate.excerpt = providedString("excerpt");
  if (providedString("category")) candidate.category = providedString("category");
  if (providedString("authorName")) candidate.authorName = providedString("authorName");
  if (providedString("publishedAt")) candidate.publishedAt = providedString("publishedAt");
  if (providedString("content")) candidate.content = providedString("content");
  if (formData.get("readMinutes") !== null) {
    candidate.readMinutes = parseInteger(formData.get("readMinutes"), 5);
  }
  if (formData.get("isPublished") !== null) {
    candidate.isPublished = parseBoolean(formData.get("isPublished"), true);
  }

  const parsed = updateBlogPostSchema.safeParse(candidate);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Invalid input for the fields provided";
    return actionError(`Invalid input: ${message}`);
  }

  // Copy only fields actually provided — the partial schema's readMinutes
  // default would otherwise overwrite the stored value on every update.
  const data: Record<string, unknown> = {};
  for (const field of Object.keys(candidate)) {
    const value = (parsed.data as Record<string, unknown>)[field];
    if (value !== undefined) data[field] = value;
  }
  if (typeof data.slug === "string") {
    data.slug = slugify(data.slug) || data.slug;
  }
  if (typeof data.publishedAt === "string" && data.publishedAt) {
    data.publishedAt = normalizeDateTime(data.publishedAt);
  }

  if (Object.keys(data).length === 0) {
    return actionError("No fields to update");
  }
  try {
    await tablesDB.updateRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.blogPosts,
      rowId: postId,
      data,
    });

    await writeAuditLog({
      actorId: caller.$id,
      actorName: caller.name,
      action: "blog.updated",
      entity: "blog_post",
      entityId: postId,
      metadata: { fields: Object.keys(data) },
    });

    revalidateHomeContentPaths();
    revalidatePath("/blog");
    revalidatePath("/admin/marketing");
    revalidateEach(getBlogDetailPaths(String(existingPost.slug ?? "")));
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to update blog post.");
  }
}

// ── Delete Blog Post ──────────────────────────────────────────────────────

export async function deleteBlogPostAction(formData: FormData): Promise<ActionResult> {
  const { user: caller } = await requireRole(["admin"]);

  const postId = String(formData.get("postId") ?? "");
  if (!postId) {
    return actionError("Invalid input: postId is required");
  }
  const { tablesDB } = await createAdminClient();
  const existingPost = (await tablesDB.getRow({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.blogPosts,
    rowId: postId,
  }).catch(() => null)) as AnyRow | null;
  if (!existingPost) {
    return actionError("Blog post not found");
  }
  try {
    await tablesDB.deleteRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.blogPosts,
      rowId: postId,
    });

    await writeAuditLog({
      actorId: caller.$id,
      actorName: caller.name,
      action: "blog.deleted",
      entity: "blog_post",
      entityId: postId,
      metadata: { slug: String(existingPost.slug ?? "") },
    });

    revalidateHomeContentPaths();
    revalidatePath("/blog");
    revalidatePath("/admin/marketing");
    revalidateEach(getBlogDetailPaths(String(existingPost.slug ?? "")));
    return actionSuccess();
  } catch (error) {
    return actionError(error instanceof Error ? error.message : "Failed to delete blog post.");
  }
}

// ── Check Slug Uniqueness ─────────────────────────────────────────────────

export async function checkSlugUniquenessAction(formData: FormData): Promise<ActionResult<{ available: boolean }>> {
  await requireRole(["admin"]);

  const slug = String(formData.get("slug") ?? "").trim();
  const excludeId = String(formData.get("excludeId") ?? "").trim();

  if (!slug) {
    return actionSuccess({ available: true });
  }

  const { tablesDB } = await createAdminClient();

  try {
    const existing = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.blogPosts,
      queries: [
        Query.equal("slug", [slug]),
        Query.limit(1),
      ],
    });

    const conflicting = existing.rows.find((row) => {
      const rowAny = row as { $id: string };
      return !excludeId || rowAny.$id !== excludeId;
    });

    return actionSuccess({ available: !conflicting });
  } catch {
    // ADM-09: fail closed — never claim a slug is available when the
    // uniqueness check could not run.
    return actionSuccess({ available: false });
  }
}

// ── Get Blog Posts for Admin ──────────────────────────────────────────────

type AdminBlogPost = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  category: string;
  content: string;
  isPublished: boolean;
  publishedAt: string;
};

export async function getAdminBlogPosts(): Promise<AdminBlogPost[]> {
  await requireRole(["admin"]);
  const { tablesDB } = await createAdminClient();

  try {
    const rows = await listAllRows<AnyRow>(
      tablesDB,
      APPWRITE_CONFIG.tables.blogPosts,
      [Query.orderDesc("$createdAt")]
    );

    return rows.map((row) => {
      return {
        id: row.$id,
        title: String(row.title ?? ""),
        slug: String(row.slug ?? ""),
        excerpt: String(row.excerpt ?? ""),
        category: String(row.category ?? ""),
        content: String(row.content ?? ""),
        isPublished: Boolean(row.isPublished),
        publishedAt: String(row.publishedAt ?? ""),
      };
    });
  } catch {
    return [];
  }
}
