import Link from "next/link";
import { CreditCard } from "lucide-react";

import { requireAuth } from "@amarbhaiya/server/appwrite/auth";
import { PageHeader, EmptyState } from "@/components/dashboard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getBillingPaymentHistory,
  type BillingPaymentRecord,
} from "@/server/actions/profile";

// LMS-12: real billing page rendering the signed-in user's payment
// history (replaces the old redirect to profile billing form).
export default async function BillingPage() {
  await requireAuth();
  const payments = await getBillingPaymentHistory();

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <PageHeader
        eyebrow="Billing"
        title="Tumhari payment history, ek jagah."
        description="Har course payment ka amount, status aur coupon — jo bhi charge hua hai, wahi dikhega. Billing details badalne ke liye profile wala form use karo."
      />

      {payments.length === 0 ? (
        <EmptyState
          icon={CreditCard}
          title="No payments yet"
          description="Jab koi paid course ya subscription kharidoge, uski payment yahan record ho jayegi."
          action={{ label: "Browse courses", href: "/courses" }}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border/40 bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b-2 border-border text-[0.68rem] font-black uppercase tracking-[0.14em] text-muted-foreground">
                  <th scope="col" className="px-5 py-4">Course</th>
                  <th scope="col" className="px-5 py-4">Amount</th>
                  <th scope="col" className="px-5 py-4">Status</th>
                  <th scope="col" className="px-5 py-4">Date</th>
                  <th scope="col" className="px-5 py-4">Coupon</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {payments.map((payment) => (
                  <BillingRow key={payment.id} payment={payment} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" size="sm" className="min-h-11">
          <Link href="/app/profile/edit#billing">Manage billing details</Link>
        </Button>
        <p className="text-xs font-medium text-muted-foreground">
          Charge se related koi dikkat? Payment wala course aur date note karke support ko batao.
        </p>
      </div>
    </div>
  );
}

function BillingRow({ payment }: { payment: BillingPaymentRecord }) {
  const amount = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: payment.currency || "INR",
    maximumFractionDigits: 2,
  }).format(payment.amount);

  const dateValue = payment.createdAt ? new Date(payment.createdAt) : null;
  const dateLabel =
    dateValue && !Number.isNaN(dateValue.getTime())
      ? dateValue.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "—";

  return (
    <tr>
      <td className="px-5 py-4 font-semibold text-foreground">
        {payment.courseTitle}
      </td>
      <td className="px-5 py-4 tabular-nums text-foreground/80">{amount}</td>
      <td className="px-5 py-4">
        <Badge variant="outline" className="capitalize">
          {payment.status}
        </Badge>
      </td>
      <td className="px-5 py-4 text-foreground/80">{dateLabel}</td>
      <td className="px-5 py-4 text-foreground/80">
        {payment.couponCode ? payment.couponCode : "—"}
      </td>
    </tr>
  );
}
