import Link from "next/link";
import { Tag, Plus, Percent, IndianRupee, Calendar, TrendingUp, DollarSign, Hash } from "lucide-react";

import { requireRole } from "@amarbhaiya/server/appwrite/auth";
import {
  getCoupons,
  getCouponAnalytics,
  type CouponItem,
} from "@/server/actions/coupons";
import {
  createCouponFormAction,
  toggleCouponFormAction,
  deleteCouponFormAction,
  updateCouponFormAction,
} from "@/server/actions/form-wrappers";
import { getAdminCourses } from "@amarbhaiya/server/appwrite/dashboard-data";
import { PageHeader, EmptyState, StatCard, StatGrid } from "@/components/dashboard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils/format";

export default async function AdminCouponsPage() {
  await requireRole(["admin", "instructor"]);
  const [coupons, courses, analytics] = await Promise.all([
    getCoupons(),
    getAdminCourses(),
    getCouponAnalytics(),
  ]);

  const activeCoupons = coupons.filter((c) => c.isActive);
  const expiredCoupons = coupons.filter((c => !c.isActive));

  return (
    <div className="flex flex-col gap-8 max-w-5xl">
      <PageHeader
        eyebrow="Admin · Coupons"
        title="Coupon Management"
        description={`${coupons.length} total coupon${coupons.length === 1 ? "" : "s"} · ${activeCoupons.length} active · ${expiredCoupons.length} inactive`}
      />

      {/* Analytics overview */}
      <StatGrid columns={4}>
        <StatCard
          label="Total Coupons"
          value={analytics.totalCoupons}
          icon={Tag}
          description={`${analytics.activeCoupons} active`}
        />
        <StatCard
          label="Total Usage"
          value={analytics.totalUsageCount}
          icon={Hash}
          description="Across all coupons"
        />
        <StatCard
          label="Total Discount Given"
          value={formatCurrency(analytics.totalDiscountGiven)}
          icon={DollarSign}
          description="Revenue lost to discounts"
        />
        <StatCard
          label="Avg. Usage per Coupon"
          value={analytics.totalCoupons > 0 ? (analytics.totalUsageCount / analytics.totalCoupons).toFixed(1) : "0"}
          icon={TrendingUp}
          description="Average uses per coupon"
        />
      </StatGrid>

      {/* Top coupons + usage by course */}
      {analytics.totalUsageCount > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
            <div className="border-b-2 border-border px-5 py-3">
              <h2 className="font-heading text-sm font-black uppercase tracking-[0.12em]">
                Top Coupons by Usage
              </h2>
            </div>
            {analytics.topCoupons.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs font-semibold text-muted-foreground">
                No coupon usage yet.
              </div>
            ) : (
              <div className="divide-y divide-border/40">
                {analytics.topCoupons.map((coupon, index) => (
                  <div
                    key={coupon.code}
                    className="flex items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums w-5">
                        #{index + 1}
                      </span>
                      <div className="min-w-0">
                        <code className="rounded-md border border-border/40 bg-background px-1.5 py-0.5 font-mono text-xs font-bold">
                          {coupon.code}
                        </code>
                        <p className="mt-0.5 text-[10px] text-muted-foreground truncate">
                          {coupon.courseTitle}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-semibold tabular-nums">{coupon.usedCount}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {coupon.type === "percent" ? `${coupon.value}%` : `₹${coupon.value}`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
            <div className="border-b-2 border-border px-5 py-3">
              <h2 className="font-heading text-sm font-black uppercase tracking-[0.12em]">
                Usage by Course
              </h2>
            </div>
            {analytics.usageByCourse.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs font-semibold text-muted-foreground">
                No course coupon usage yet.
              </div>
            ) : (
              <div className="divide-y divide-border/40">
                {analytics.usageByCourse.map((course) => (
                  <div
                    key={course.courseTitle}
                    className="flex items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{course.courseTitle}</p>
                      <p className="text-[10px] text-muted-foreground">{course.couponCount} coupons</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-semibold tabular-nums">{course.totalUsed}</p>
                      <p className="text-[10px] text-muted-foreground">uses</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Create coupon form */}
      <section className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
        <div className="flex items-center gap-2 border-b border-border/40 px-5 py-3.5">
          <Tag className="size-4 text-muted-foreground" />
          <div>
            <h2 className="font-heading text-sm font-black uppercase tracking-[0.12em]">
              Create new coupon
            </h2>
            <p className="text-xs text-muted-foreground">
              Set up a discount coupon for any course — percent or fixed amount.
            </p>
          </div>
        </div>

        <form action={createCouponFormAction} className="flex flex-col gap-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="code" className="text-xs font-semibold text-muted-foreground">
                Coupon code
              </label>
              <input
                id="code"
                name="code"
                required
                placeholder="SUMMER25"
                className="input-field w-full h-10 px-3 text-sm rounded-lg border border-border/40 bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="courseId" className="text-xs font-semibold text-muted-foreground">
                Course
              </label>
              <select
                id="courseId"
                name="courseId"
                required
                className="input-field--select w-full h-10 text-sm rounded-lg border border-border/40 bg-background"
                defaultValue=""
              >
                <option value="" disabled>Select course</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="type" className="text-xs font-semibold text-muted-foreground">
                Discount type
              </label>
              <select
                id="type"
                name="type"
                required
                className="input-field--select w-full h-10 text-sm rounded-lg border border-border/40 bg-background"
              >
                <option value="percent">Percent (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="value" className="text-xs font-semibold text-muted-foreground">
                Value
              </label>
              <input
                id="value"
                name="value"
                type="number"
                required
                min="1"
                placeholder="25"
                className="input-field w-full h-10 px-3 text-sm rounded-lg border border-border/40 bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="maxUses" className="text-xs font-semibold text-muted-foreground">
                Max uses
              </label>
              <input
                id="maxUses"
                name="maxUses"
                type="number"
                required
                min="1"
                defaultValue="100"
                className="input-field w-full h-10 px-3 text-sm rounded-lg border border-border/40 bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="expiresAt" className="text-xs font-semibold text-muted-foreground">
                Expiry date <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <input
                id="expiresAt"
                name="expiresAt"
                type="date"
                className="input-field w-full h-10 px-3 text-sm rounded-lg border border-border/40 bg-background"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" size="sm">
              <Plus className="size-3.5" />
              Create Coupon
            </Button>
          </div>
        </form>
      </section>

      {/* Coupon list */}
      {coupons.length === 0 ? (
        <EmptyState
          icon={Tag}
          title="No coupons yet"
          description="Create your first coupon to offer discounts on courses."
        />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
          <div className="flex items-center justify-between border-b border-border/40 px-5 py-3.5">
            <div>
              <h2 className="font-heading text-sm font-black uppercase tracking-[0.12em]">
                All Coupons
              </h2>
              <p className="text-xs text-muted-foreground">{coupons.length} coupons</p>
            </div>
            <Badge variant="outline">{activeCoupons.length} active</Badge>
          </div>

          <div className="hidden items-center gap-3 border-b border-border/40 px-5 py-3 text-xs uppercase tracking-[0.15em] text-muted-foreground md:grid md:grid-cols-[100px_1fr_80px_80px_100px_80px_100px_80px]">
            <span>Code</span>
            <span>Course</span>
            <span>Type</span>
            <span>Value</span>
            <span>Usage</span>
            <span>Expires</span>
            <span>Status</span>
            <span></span>
          </div>

          <div className="divide-y divide-border/40">
            {coupons.map((coupon) => (
              <CouponRow key={coupon.id} coupon={coupon} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function CouponRow({ coupon }: { coupon: CouponItem }) {
  return (
    <div className="flex flex-col gap-2 px-5 py-4 transition-colors hover:bg-accent/30 md:grid md:grid-cols-[100px_1fr_80px_80px_100px_80px_100px_80px] md:items-center md:gap-3">
      <div>
        <code className="rounded-md border border-border/40 bg-background px-1.5 py-0.5 font-mono text-xs font-bold">
          {coupon.code}
        </code>
      </div>

      <div className="min-w-0">
        {coupon.courseId && coupon.courseSlug ? (
          <Link
            href={`/courses/${coupon.courseSlug}`}
            target="_blank"
            className="line-clamp-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {coupon.courseTitle}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">{coupon.courseTitle}</p>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {coupon.type === "percent" ? (
          <Percent className="size-3 text-muted-foreground" />
        ) : (
          <IndianRupee className="size-3 text-muted-foreground" />
        )}
        <span className="text-xs font-semibold">{coupon.type === "percent" ? "Percent" : "Fixed"}</span>
      </div>

      <span className="text-sm font-semibold tabular-nums">
        {coupon.type === "percent" ? `${coupon.value}%` : `₹${coupon.value}`}
      </span>

      <div className="flex items-center gap-1 text-xs tabular-nums">
        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-border">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${Math.min((coupon.usedCount / Math.max(coupon.maxUses, 1)) * 100, 100)}%` }}
          />
        </div>
        <span className="text-muted-foreground">
          {coupon.usedCount}/{coupon.maxUses}
        </span>
      </div>

      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        {coupon.expiresAt ? (
          <>
            <Calendar className="size-3" />
            {new Date(coupon.expiresAt).toLocaleDateString("en-IN")}
          </>
        ) : (
          <span className="text-muted-foreground/60">No expiry</span>
        )}
      </div>

      <div>
        {coupon.isActive ? (
          <Badge variant="default" className="bg-emerald-600 text-xs">Active</Badge>
        ) : (
          <Badge variant="outline" className="text-xs">Inactive</Badge>
        )}
      </div>

      <div className="flex items-center gap-2">
        <form action={toggleCouponFormAction} onSubmit={(e) => {
          if (!confirm(coupon.isActive ? `Deactivate coupon ${coupon.code}?` : `Activate coupon ${coupon.code}?`)) {
            e.preventDefault();
          }
        }}>
          <input type="hidden" name="couponId" value={coupon.id} />
          <input type="hidden" name="isActive" value={coupon.isActive ? "false" : "true"} />
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            {coupon.isActive ? "Deactivate" : "Activate"}
          </button>
        </form>
        <span className="text-border" aria-hidden="true">·</span>
        <form action={deleteCouponFormAction} onSubmit={(e) => {
          if (!confirm(`Permanently delete coupon ${coupon.code}? This cannot be undone.`)) {
            e.preventDefault();
          }
        }}>
          <input type="hidden" name="couponId" value={coupon.id} />
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/10"
          >
            Delete
          </button>
        </form>
      </div>

      <details className="md:col-span-full">
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground hover:text-foreground">
          Edit coupon
        </summary>
        <form action={updateCouponFormAction} className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="couponId" value={coupon.id} />
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
            Value
            <input
              name="value"
              type="number"
              min="1"
              step="any"
              required
              defaultValue={coupon.value}
              className="input-field h-9 w-24 px-2 text-sm rounded-lg border border-border/40 bg-background"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
            Max uses
            <input
              name="maxUses"
              type="number"
              min="1"
              step="1"
              required
              defaultValue={coupon.maxUses}
              className="input-field h-9 w-24 px-2 text-sm rounded-lg border border-border/40 bg-background"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
            Expiry (optional)
            <input
              name="expiresAt"
              type="date"
              defaultValue={coupon.expiresAt ? coupon.expiresAt.slice(0, 10) : ""}
              className="input-field h-9 px-2 text-sm rounded-lg border border-border/40 bg-background"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
            Status
            <select
              name="isActive"
              defaultValue={coupon.isActive ? "true" : "false"}
              className="input-field--select h-9 px-2 text-sm rounded-lg border border-border/40 bg-background"
            >
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </label>
          <Button type="submit" variant="secondary" size="sm">
            Save changes
          </Button>
        </form>
      </details>
    </div>
  );
}
