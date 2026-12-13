import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pin, Lock, MessageSquare } from "lucide-react";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import {
  createForumReplyFormAction,
  deleteForumReplyFormAction,
  deleteForumThreadFormAction,
  deleteOwnForumReplyFormAction,
  editForumReplyFormAction,
  editForumThreadFormAction,
} from "@/server/actions/form-wrappers";
import {
  getForumThreadDetail,
  getForumThreadReplies,
} from "@/server/actions/community";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import { formatRelativeTime } from "@/lib/utils/format";
import { EmptyState } from "@/components/dashboard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type PageProps = {
  params: Promise<{ threadId: string }>;
};

export default async function ThreadDetailPage({ params }: PageProps) {
  const user = await requireAuth();
  const role = getUserRole(user);
  const isMod = role === "admin" || role === "moderator";
  const { threadId } = await params;

  const [thread, replies] = await Promise.all([
    getForumThreadDetail(threadId),
    getForumThreadReplies(threadId),
  ]);

  if (!thread) {
    notFound();
  }

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {/* Back link */}
      <Link
        href="/app/community"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors w-fit"
      >
        <ArrowLeft className="size-4" />
        Back to Community
      </Link>

      {/* Thread header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border/40 bg-surface p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{thread.categoryName}</Badge>
          {thread.pinned && (
            <Badge variant="ghost">
              <Pin className="size-3" />
              Pinned
            </Badge>
          )}
          {thread.locked && (
            <Badge variant="outline">
              <Lock className="size-3" />
              Locked
            </Badge>
          )}
        </div>

        <h1 className="font-heading text-3xl font-normal leading-tight tracking-[-0.02em] md:text-5xl">
          {thread.title}
        </h1>

        <div className="flex flex-wrap items-center gap-4 text-sm font-medium text-muted-foreground">
          <span>
            by{" "}
            <span className="text-foreground font-medium">
              {thread.author}
            </span>
          </span>
          {thread.authorRole !== "student" && (
            <Badge variant="outline" className="text-[10px]">
              {thread.authorRole}
            </Badge>
          )}
          {thread.createdAt && (
            <span>{formatRelativeTime(thread.createdAt)}</span>
          )}
        </div>
      </div>

      {/* Thread body */}
      <div className="rounded-2xl border border-border/40 bg-surface p-5">
        <p className="whitespace-pre-wrap text-sm font-medium leading-8 text-foreground/85">
          {thread.body}
        </p>
      </div>

      {/* Thread management (owner / moderator) */}
      {(thread.authorId === user.$id || isMod) && (
        <div className="flex flex-col gap-3">
          <details className="rounded-2xl border border-border/40 bg-surface p-5">
            <summary className="cursor-pointer text-sm font-semibold text-muted-foreground hover:text-foreground">
              Edit thread
            </summary>
            <form action={editForumThreadFormAction} className="mt-4 flex flex-col gap-4">
              <input type="hidden" name="threadId" value={thread.id} />
              <div className="space-y-2">
                <Label htmlFor="edit-thread-title">Title</Label>
                <Input
                  id="edit-thread-title"
                  name="title"
                  required
                  minLength={6}
                  defaultValue={thread.title}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-thread-body">Body</Label>
                <Textarea
                  id="edit-thread-body"
                  name="body"
                  required
                  minLength={12}
                  rows={5}
                  defaultValue={thread.body}
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="secondary" size="sm">
                  Save changes
                </Button>
              </div>
            </form>
          </details>
          <form action={deleteForumThreadFormAction}>
            <input type="hidden" name="threadId" value={thread.id} />
            <Button type="submit" variant="destructive" size="xs">
              Delete thread
            </Button>
          </form>
        </div>
      )}

      {/* Replies section */}
      <section className="flex flex-col gap-4">
        <h2 className="font-heading text-lg font-normal tracking-[-0.02em] text-muted-foreground">
          Replies ({replies.length})
        </h2>

        {replies.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No replies yet"
            description={
              thread.locked
                ? "This thread is locked. No new replies can be added."
                : "Be the first to reply to this discussion."
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {replies.map((reply) => (
              <div
                key={reply.id}
                className="space-y-3 rounded-2xl border border-border/40 bg-surface p-5"
              >
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-semibold">{reply.userName}</span>
                  {reply.userRole !== "student" && (
                    <Badge variant="outline" className="text-[10px]">
                      {reply.userRole}
                    </Badge>
                  )}
                  {reply.createdAt && (
                    <span className="text-xs text-muted-foreground">
                      {formatRelativeTime(reply.createdAt)}
                    </span>
                  )}
                </div>

                {reply.isDeleted ? (
                  <p className="text-sm italic text-muted-foreground">
                    This reply has been removed by a moderator.
                  </p>
                ) : (
                  <>
                    <p className="whitespace-pre-wrap text-sm font-medium leading-7 text-foreground/85">
                      {reply.body}
                    </p>
                    {reply.userId === user.$id && (
                      <div className="mt-2 flex flex-col gap-2">
                        <details>
                          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground hover:text-foreground w-fit">
                            Edit reply
                          </summary>
                          <form
                            action={editForumReplyFormAction}
                            className="mt-2 flex flex-col gap-2"
                          >
                            <input type="hidden" name="replyId" value={reply.id} />
                            <Textarea
                              name="body"
                              required
                              minLength={3}
                              rows={3}
                              defaultValue={reply.body}
                              aria-label="Edit your reply"
                            />
                            <div>
                              <Button type="submit" variant="secondary" size="xs">
                                Save reply
                              </Button>
                            </div>
                          </form>
                        </details>
                        <form action={deleteOwnForumReplyFormAction}>
                          <input type="hidden" name="replyId" value={reply.id} />
                          <input type="hidden" name="threadId" value={thread.id} />
                          <Button type="submit" variant="destructive" size="xs">
                            Delete reply
                          </Button>
                        </form>
                      </div>
                    )}
                    {isMod && reply.userId !== user.$id && (
                      <form action={deleteForumReplyFormAction} className="mt-2">
                        <input type="hidden" name="replyId" value={reply.id} />
                        <input type="hidden" name="threadId" value={thread.id} />
                        <Button
                          type="submit"
                          variant="destructive"
                          size="xs"
                        >
                          Remove reply
                        </Button>
                      </form>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Reply form */}
      {thread.locked ? (
        <div className="rounded-2xl border border-border/40 bg-surface p-5 text-sm font-medium text-muted-foreground">
          <Lock className="mb-1 inline-block size-4" /> This thread is locked.
          New replies are disabled.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
          <div className="border-b-2 border-border px-5 py-4">
            <h2 className="font-heading text-lg font-normal tracking-[-0.02em]">
              Write a reply
            </h2>
            <p className="mt-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Help clearly. Short answer bhi chalega, bas useful ho.
            </p>
          </div>
          <form
            action={createForumReplyFormAction}
            className="flex flex-col gap-4 p-5"
          >
            <input type="hidden" name="threadId" value={thread.id} />

            <div className="space-y-2">
              <Label htmlFor="reply-body">Your reply</Label>
              <Textarea
                id="reply-body"
                name="body"
                required
                minLength={3}
                rows={4}
                placeholder="Answer, suggestion, ya follow-up doubt likho..."
              />
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="secondary">
                Post reply
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
