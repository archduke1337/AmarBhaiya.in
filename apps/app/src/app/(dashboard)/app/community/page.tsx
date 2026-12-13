import Link from "next/link";
import { MessageSquare, Pin } from "lucide-react";

import { createForumThreadFormAction } from "@/server/actions/form-wrappers";
import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import {
  getCommunityCategoriesData,
  getCommunityThreadsDataPage,
} from "@amarbhaiya/server/appwrite/dashboard-data";
import { PageHeader, EmptyState } from "@/components/dashboard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type SearchParams = Promise<{ page?: string; category?: string }>;

export default async function CommunityPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireAuth();
  const params = await searchParams;
  const pageParam = Number.parseInt(typeof params.page === "string" ? params.page : "", 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const categoryId = typeof params.category === "string" ? params.category : "";

  const [{ threads, total, totalPages }, categories] = await Promise.all([
    getCommunityThreadsDataPage({ page, perPage: 20, categoryId: categoryId || undefined }),
    getCommunityCategoriesData(),
  ]);

  const buildHref = (targetPage: number, targetCategory: string) => {
    const query = new URLSearchParams();
    if (targetCategory) query.set("category", targetCategory);
    if (targetPage > 1) query.set("page", String(targetPage));
    const qs = query.toString();
    return qs ? `/app/community?${qs}` : "/app/community";
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Community"
        title="Doubt ko andar mat rakho. Community mein pooch lo."
        description="Course ya lesson ka doubt exact page par poochna best hai. General study questions, planning, aur peer help ke liye yeh community space hai."
      />

      {/* Create thread form */}
      <div className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
        <div className="border-b-2 border-border px-5 py-4">
          <h2 className="font-heading text-lg font-normal tracking-[-0.02em]">
            Start a discussion
          </h2>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Clear title likho. Body mein context do. Log help kar payenge.
          </p>
        </div>

        {categories.length === 0 ? (
          <div className="px-5 py-6 text-sm font-medium leading-7 text-muted-foreground">
            Abhi community categories set nahi hui hain. Categories publish hote hi thread start kar paoge.
          </div>
        ) : (
          <form action={createForumThreadFormAction} className="flex flex-col gap-4 p-5">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="forumCatId">Category</Label>
                <select
                  id="forumCatId"
                  name="forumCatId"
                  className="h-11 w-full rounded-[calc(var(--radius)+2px)] border border-border bg-input px-3.5 text-sm font-semibold text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
                  required
                  defaultValue={categories[0]?.id ?? ""}
                >
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="thread-title">Thread title</Label>
                <Input
                  id="thread-title"
                  type="text"
                  name="title"
                  placeholder="Example: Class 10 maths quadratic doubts"
                  required
                  minLength={6}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="thread-body">Your message</Label>
              <Textarea
                id="thread-body"
                name="body"
                placeholder="Kya samajh nahi aa raha? Course/subject mention kar do, aur jitna context ho utna likho..."
                required
                minLength={12}
              />
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="secondary">
                Post thread
              </Button>
            </div>
          </form>
        )}
      </div>

      {/* Category filter */}
      <div className="flex flex-wrap gap-2">
        <Link
          href={buildHref(1, "")}
          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${!categoryId ? "border-accent bg-accent/10 text-accent" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
        >
          All categories
        </Link>
        {categories.map((category) => (
          <Link
            key={category.id}
            href={buildHref(1, category.id)}
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${categoryId === category.id ? "border-accent bg-accent/10 text-accent" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
          >
            {category.name}
          </Link>
        ))}
      </div>

      {/* Thread list */}
      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-normal tracking-[-0.02em] text-muted-foreground">
          Discussions ({total})
        </h2>

        {threads.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No discussions yet"
            description="Pehla thread start kar sakte ho. Bas question clear rakho, taaki help karna easy ho."
          />
        ) : (
          threads.map((thread) => (
            <div
              key={thread.id}
              className="group space-y-3 rounded-2xl border border-border/40 bg-surface transition-transform hover:-translate-y-1"
            >
              <div className="flex items-center justify-between gap-4">
                <Badge variant="outline">{thread.category}</Badge>
                {thread.pinned && (
                  <Badge variant="ghost">
                    <Pin className="size-3" />
                    Pinned
                  </Badge>
                )}
              </div>

              <h3 className="font-heading text-2xl font-normal leading-tight tracking-[-0.02em]">
                <Link
                  href={`/app/community/${thread.id}`}
                  className="hover:underline underline-offset-4"
                >
                  {thread.title}
                </Link>
              </h3>

              <div className="flex flex-wrap items-center gap-5 text-sm font-medium text-muted-foreground">
                <span>by {thread.author}</span>
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="size-4" />
                  {thread.replies} replies
                </span>
              </div>
            </div>
          ))
        )}

        {totalPages > 1 && (
          <nav className="flex items-center justify-between gap-4 pt-2" aria-label="Discussions pages">
            {page > 1 ? (
              <Link
                href={buildHref(page - 1, categoryId)}
                className="inline-flex items-center rounded-lg border border-border/60 px-3 py-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"
              >
                ← Previous
              </Link>
            ) : (
              <span className="inline-flex items-center rounded-lg border border-border/40 px-3 py-1.5 text-sm font-semibold text-muted-foreground/50">
                ← Previous
              </span>
            )}
            <span className="text-sm font-medium text-muted-foreground">
              Page {Math.min(page, totalPages)} of {totalPages}
            </span>
            {page < totalPages ? (
              <Link
                href={buildHref(page + 1, categoryId)}
                className="inline-flex items-center rounded-lg border border-border/60 px-3 py-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"
              >
                Next →
              </Link>
            ) : (
              <span className="inline-flex items-center rounded-lg border border-border/40 px-3 py-1.5 text-sm font-semibold text-muted-foreground/50">
                Next →
              </span>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}
