import { Query } from "node-appwrite";
import { APPWRITE_CONFIG } from "../config";
import { createSessionClient } from "../server";
import {
  safeListAllRows, toDate,
  type CommunityThreadItem, type CommunityCategoryItem,
  type ForumCategoryRow, type ForumThreadRow,
} from "./internal";

export async function getCommunityThreadsData(): Promise<CommunityThreadItem[]> {
  try {
    const { tablesDB } = await createSessionClient();
    const [categoryRows, threadRows] = await Promise.all([
      safeListAllRows<ForumCategoryRow>(tablesDB, APPWRITE_CONFIG.tables.forumCategories),
      safeListAllRows<ForumThreadRow>(tablesDB, APPWRITE_CONFIG.tables.forumThreads),
    ]);
    const categoryNameById = new Map<string, string>(
      categoryRows.map((c) => [c.$id, typeof c.name === "string" ? c.name : "General"])
    );
    return threadRows
      .sort((a, b) => {
        const aPinned = Boolean(a.isPinned) ? 1 : 0;
        const bPinned = Boolean(b.isPinned) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        const aDate = toDate(a.lastReplyAt ?? a.createdAt)?.getTime() ?? 0;
        const bDate = toDate(b.lastReplyAt ?? b.createdAt)?.getTime() ?? 0;
        return bDate - aDate;
      })
      .map((thread) => ({
        id: thread.$id,
        title: typeof thread.title === "string" ? thread.title : "Untitled thread",
        authorId: typeof thread.userId === "string" ? thread.userId : "",
        author: typeof thread.userName === "string" ? thread.userName : "Unknown user",
        replies: typeof thread.replyCount === "number" ? thread.replyCount : 0,
        pinned: Boolean(thread.isPinned),
        locked: Boolean(thread.isLocked),
        category: (typeof thread.forumCatId === "string" && categoryNameById.get(thread.forumCatId)) || "General",
      }));
  } catch {
    return [];
  }
}

export type CommunityThreadsPage = {
  threads: CommunityThreadItem[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
  categoryId: string;
};

/**
 * Paginated thread list (LMS-10). DB-level limit/offset with the filtered
 * Appwrite `total`; `categoryId` filters on forumCatId when provided.
 * Ordering matches the legacy helper (pinned first, then latest activity).
 */
export async function getCommunityThreadsDataPage(options?: {
  page?: number;
  perPage?: number;
  categoryId?: string;
}): Promise<CommunityThreadsPage> {
  const perPage = Math.min(
    Math.max(1, Math.floor(options?.perPage ?? 20) || 20),
    100
  );
  const page = Math.max(1, Math.floor(options?.page ?? 1) || 1);
  const categoryId = (options?.categoryId ?? "").trim();
  const fallback: CommunityThreadsPage = {
    threads: [],
    total: 0,
    page,
    perPage,
    totalPages: 1,
    categoryId,
  };

  try {
    const { tablesDB } = await createSessionClient();
    const queries: string[] = [];
    if (categoryId) queries.push(Query.equal("forumCatId", [categoryId]));
    queries.push(
      Query.orderDesc("isPinned"),
      Query.orderDesc("lastReplyAt"),
      Query.orderDesc("$createdAt"),
      Query.limit(perPage),
      Query.offset((page - 1) * perPage)
    );

    const [categoryRows, threadResult] = await Promise.all([
      safeListAllRows<ForumCategoryRow>(tablesDB, APPWRITE_CONFIG.tables.forumCategories),
      tablesDB.listRows<ForumThreadRow>({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.forumThreads,
        queries,
      }),
    ]);
    const categoryNameById = new Map<string, string>(
      categoryRows.map((c) => [c.$id, typeof c.name === "string" ? c.name : "General"])
    );

    const total = threadResult.total;
    return {
      threads: threadResult.rows.map((thread) => ({
        id: thread.$id,
        title: typeof thread.title === "string" ? thread.title : "Untitled thread",
        authorId: typeof thread.userId === "string" ? thread.userId : "",
        author: typeof thread.userName === "string" ? thread.userName : "Unknown user",
        replies: typeof thread.replyCount === "number" ? thread.replyCount : 0,
        pinned: Boolean(thread.isPinned),
        locked: Boolean(thread.isLocked),
        category:
          (typeof thread.forumCatId === "string" && categoryNameById.get(thread.forumCatId)) ||
          "General",
      })),
      total,
      page,
      perPage,
      totalPages: Math.max(1, Math.ceil(total / perPage)),
      categoryId,
    };
  } catch {
    return fallback;
  }
}

export async function getCommunityCategoriesData(): Promise<CommunityCategoryItem[]> {
  try {
    const { tablesDB } = await createSessionClient();
    const categoryRows = await safeListAllRows<ForumCategoryRow>(
      tablesDB, APPWRITE_CONFIG.tables.forumCategories,
      [Query.orderAsc("order")]
    );
    return categoryRows.map((c) => ({
      id: c.$id,
      name: typeof c.name === "string" ? c.name : "General",
    }));
  } catch {
    return [];
  }
}
