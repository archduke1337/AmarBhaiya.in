process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT ??= "https://cloud.appwrite.io/v1";
process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID ??= "test-project";
process.env.APPWRITE_API_KEY ??= "test-api-key";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { $id: string };

const store = vi.hoisted(() => ({
  courses: [] as Row[],
  lessons: [] as Row[],
  enrollments: [] as Row[],
  subscriptions: [] as Row[],
}));

function parseQueries(queries: string[]): { filters: Array<[string, string[]]>; limit: number } {
  const filters: Array<[string, string[]]> = [];
  let limit = 25;
  for (const q of queries) {
    const eq = /^equal\("([^"]+)",\s*\[(.*)\]\)$/.exec(q);
    if (eq) {
      const values = eq[2]
        .split(",")
        .map((v) => v.trim().replace(/^"|"$/g, ""))
        .filter(Boolean);
      filters.push([eq[1], values]);
      continue;
    }
    const lim = /^limit\((\d+)\)$/.exec(q);
    if (lim) limit = Number(lim[1]);
  }
  return { filters, limit };
}

const fakeTablesDB = {
  async getRow({ tableId, rowId }: { tableId: string; rowId: string }) {
    const table = (store as Record<string, Row[]>)[tableId] ?? [];
    const row = table.find((r) => r.$id === rowId);
    if (!row) throw new Error("row not found");
    return row;
  },
  async listRows({ tableId, queries = [] }: { tableId: string; queries?: string[] }) {
    const table = (store as Record<string, Row[]>)[tableId] ?? [];
    const { filters, limit } = parseQueries(queries);
    const rows = table.filter((row) =>
      filters.every(([field, values]) => values.includes(String(row[field] ?? "")))
    );
    return { rows: rows.slice(0, limit), total: rows.length };
  },
};

vi.mock("@amarbhaiya/server/appwrite/server", () => ({
  createAdminClient: async () => ({ tablesDB: fakeTablesDB }),
  createSessionClient: async () => {
    throw new Error("unused in entitlement tests");
  },
  createPublicClient: async () => ({ tablesDB: fakeTablesDB }),
}));
vi.mock("@amarbhaiya/server/appwrite/config", () => ({
  APPWRITE_CONFIG: {
    databaseId: "db",
    tables: {
      courses: "courses",
      lessons: "lessons",
      enrollments: "enrollments",
      subscriptions: "subscriptions",
    },
  },
}));

const { resolveEntitlement } = await import("@amarbhaiya/server/appwrite/access");

const COURSE_SUB = { $id: "c-sub", isPublished: true, accessModel: "subscription" };
const COURSE_PAID = { $id: "c-paid", isPublished: true, accessModel: "paid" };
const COURSE_FREE = { $id: "c-free", isPublished: true, accessModel: "free" };
const LESSON_PAID = { $id: "l1", courseId: "c-paid", isFreePreview: true };

function reset() {
  store.courses = [COURSE_SUB, COURSE_PAID, COURSE_FREE];
  store.lessons = [LESSON_PAID];
  store.enrollments = [];
  store.subscriptions = [];
}

describe("LMS-01 entitlement: subscription access == completion", () => {
  beforeEach(reset);

  it("subscriber with active subscription can access AND complete (regression)", async () => {
    store.subscriptions = [
      { $id: "s1", userId: "u1", status: "active", endDate: new Date(Date.now() + 86400000).toISOString() },
    ];
    const ent = await resolveEntitlement({ courseId: "c-sub", userId: "u1" });
    expect(ent.canAccess).toBe(true);
    expect(ent.canComplete).toBe(true);
  });

  it("plain enrollment row alone does NOT qualify for subscription courses", async () => {
    store.enrollments = [
      { $id: "e1", userId: "u1", courseId: "c-sub", isActive: true, status: "active", accessModel: "free", paymentId: "" },
    ];
    const ent = await resolveEntitlement({ courseId: "c-sub", userId: "u1" });
    expect(ent.canComplete).toBe(false);
  });

  it("legacy paid enrollment (paid + paymentId) qualifies for subscription courses", async () => {
    store.enrollments = [
      { $id: "e1", userId: "u1", courseId: "c-sub", isActive: true, status: "active", accessModel: "paid", paymentId: "pay_1" },
    ];
    const ent = await resolveEntitlement({ courseId: "c-sub", userId: "u1" });
    expect(ent.canComplete).toBe(true);
  });

  it("legacy subscription enrollment WITH paymentId qualifies (PAY-06 backfill safety)", async () => {
    store.enrollments = [
      { $id: "e1", userId: "u1", courseId: "c-sub", isActive: true, status: "active", accessModel: "subscription", paymentId: "pay_2" },
    ];
    const ent = await resolveEntitlement({ courseId: "c-sub", userId: "u1" });
    expect(ent.canComplete).toBe(true);
  });

  it("expired subscription denies completion", async () => {
    store.subscriptions = [
      { $id: "s1", userId: "u1", status: "active", endDate: new Date(Date.now() - 86400000).toISOString() },
    ];
    const ent = await resolveEntitlement({ courseId: "c-sub", userId: "u1" });
    expect(ent.canComplete).toBe(false);
  });
});

describe("Entitlement basics (paid/free/preview/unpublished)", () => {
  beforeEach(reset);

  it("paid course: active enrollment grants, cancelled does not", async () => {
    store.enrollments = [
      { $id: "e1", userId: "u1", courseId: "c-paid", isActive: true, status: "active", accessModel: "paid", paymentId: "pay_3" },
    ];
    expect((await resolveEntitlement({ courseId: "c-paid", userId: "u1" })).canComplete).toBe(true);

    store.enrollments = [
      { $id: "e1", userId: "u1", courseId: "c-paid", isActive: false, status: "cancelled", accessModel: "paid", paymentId: "pay_3" },
    ];
    expect((await resolveEntitlement({ courseId: "c-paid", userId: "u1" })).canComplete).toBe(false);
  });

  it("free course: anyone authenticated can complete", async () => {
    const ent = await resolveEntitlement({ courseId: "c-free", userId: "anyone" });
    expect(ent.canAccess).toBe(true);
    expect(ent.canComplete).toBe(true);
  });

  it("preview lesson grants access but never completion", async () => {
    const ent = await resolveEntitlement({ courseId: "c-paid", userId: "u1", lessonId: "l1" });
    expect(ent.canAccess).toBe(true);
    expect(ent.canComplete).toBe(false);
    expect(ent.isPreviewLesson).toBe(true);
  });

  it("AUTH-07: missing isPublished flag is treated as unpublished (fail-closed)", async () => {
    store.courses = [{ $id: "c-legacy", accessModel: "free" }];
    const ent = await resolveEntitlement({ courseId: "c-legacy", userId: "u1" });
    expect(ent.canAccess).toBe(false);
    expect(ent.canComplete).toBe(false);
  });
});
