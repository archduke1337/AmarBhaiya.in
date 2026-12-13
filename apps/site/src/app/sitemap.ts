import type { MetadataRoute } from "next";
import { Query } from "node-appwrite";

export const revalidate = 3600;

const STATIC_ROUTES = [
  { path: "/", priority: 1.0, changeFreq: "weekly" as const },
  { path: "/courses", priority: 0.9, changeFreq: "daily" as const },
  { path: "/notes", priority: 0.8, changeFreq: "weekly" as const },
  { path: "/certificates", priority: 0.6, changeFreq: "monthly" as const },
  { path: "/blog", priority: 0.8, changeFreq: "weekly" as const },
  { path: "/about", priority: 0.6, changeFreq: "monthly" as const },
  { path: "/pricing", priority: 0.6, changeFreq: "monthly" as const },
  { path: "/faq", priority: 0.5, changeFreq: "monthly" as const },
  { path: "/contact", priority: 0.5, changeFreq: "monthly" as const },
  { path: "/support", priority: 0.4, changeFreq: "monthly" as const },
  { path: "/parents", priority: 0.4, changeFreq: "monthly" as const },
  { path: "/legal", priority: 0.4, changeFreq: "yearly" as const },
  { path: "/privacy", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/terms", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/refund-policy", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/cookie-policy", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/grievance-redressal", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/community-guidelines", priority: 0.3, changeFreq: "yearly" as const },
  { path: "/careers", priority: 0.4, changeFreq: "monthly" as const },
];

function validDate(value: unknown): Date | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://amarbhaiya.in";

  // SEO-02: static entries omit lastModified rather than fabricating a
  // fresh build date on every regeneration.
  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((r) => ({
    url: `${baseUrl}${r.path}`,
    changeFrequency: r.changeFreq as "weekly" | "daily" | "monthly" | "yearly",
    priority: r.priority,
  }));

  try {
    const [{ APPWRITE_CONFIG }, { createAdminClient }, { safeListAllRows }] = await Promise.all([
      import("@amarbhaiya/server/appwrite/config"),
      import("@amarbhaiya/server/appwrite/server"),
      import("@amarbhaiya/server/appwrite/dashboard-data/internal"),
    ]);
    const { tablesDB } = await createAdminClient();

    // SEO-01: only published content, and only rows with a real slug
    // (never fall back to the internal $id in a public URL).
    const [courseRows, blogRows] = await Promise.all([
      safeListAllRows(tablesDB, APPWRITE_CONFIG.tables.courses, [
        Query.equal("isPublished", [true]),
      ]),
      safeListAllRows(tablesDB, APPWRITE_CONFIG.tables.blogPosts, [
        Query.equal("isPublished", [true]),
      ]),
    ]);

    const courseEntries: MetadataRoute.Sitemap = courseRows
      .filter((course) => typeof course.slug === "string" && course.slug.trim().length > 0)
      .map((course) => {
        const lastModified = validDate(course.$updatedAt);
        return {
          url: `${baseUrl}/courses/${String(course.slug)}`,
          ...(lastModified ? { lastModified } : {}),
          changeFrequency: "weekly" as const,
          priority: 0.7,
        };
      });

    const blogEntries: MetadataRoute.Sitemap = blogRows
      .filter((post) => typeof post.slug === "string" && post.slug.trim().length > 0)
      .map((post) => {
        const lastModified =
          validDate(post.publishedAt) ?? validDate(post.$updatedAt);
        return {
          url: `${baseUrl}/blog/${String(post.slug)}`,
          ...(lastModified ? { lastModified } : {}),
          changeFrequency: "monthly" as const,
          priority: 0.6,
        };
      });

    return [...staticEntries, ...courseEntries, ...blogEntries];
  } catch {
    return staticEntries;
  }
}
