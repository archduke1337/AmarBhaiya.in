import { ID, Query } from "node-appwrite";

import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { isActiveEnrollmentRow } from "@amarbhaiya/server/appwrite/dashboard-data/internal";
import type { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

type TablesDbClient = Awaited<ReturnType<typeof createAdminClient>>["tablesDB"];

type PaymentStatus = "pending" | "completed" | "failed" | "refunded";

type PaymentRow = AnyRow & {
  userId?: string;
  courseId?: string;
  amount?: number;
  currency?: string;
  status?: string;
  providerPaymentId?: string;
  couponCode?: string;
};
type EnrollmentRow = AnyRow & {
  paymentId?: string;
  accessModel?: string;
  isActive?: boolean;
  status?: string;
  enrolledAt?: string;
};
type CourseRow = AnyRow & {
  slug?: string;
  accessModel?: string;
  price?: number;
};

function normalizePaymentStatus(value: unknown): PaymentStatus | null {
  return value === "pending" ||
    value === "completed" ||
    value === "failed" ||
    value === "refunded"
    ? value
    : null;
}

export function canTransitionPaymentStatus(
  currentStatus: PaymentStatus | null,
  nextStatus: PaymentStatus,
  allowTerminalRecovery = false
): boolean {
  if (currentStatus === null) {
    return nextStatus === "pending";
  }

  if (currentStatus === nextStatus) {
    return true;
  }

  switch (currentStatus) {
    case "pending":
      return nextStatus === "completed" || nextStatus === "failed" || nextStatus === "refunded";
    case "completed":
      return nextStatus === "refunded";
    case "failed":
      // PAY-03: terminal recovery is opt-in and caller-asserted (verify route
      // only enables it after fetching a captured, amount-matching provider
      // payment). "refunded" is always terminal — money was returned.
      return allowTerminalRecovery && nextStatus === "completed";
    case "refunded":
      return false;
    default:
      return false;
  }
}

function isEnrollmentActive(enrollment: EnrollmentRow): boolean {
  return isActiveEnrollmentRow(enrollment as unknown as Parameters<typeof isActiveEnrollmentRow>[0]);
}

async function findPaymentsByProviderRef(
  tablesDB: TablesDbClient,
  providerRef: string,
  providerPaymentId?: string | null
): Promise<PaymentRow[]> {
  const queries = providerPaymentId
    ? [Query.equal("providerPaymentId", [providerPaymentId]), Query.limit(2)]
    : [Query.equal("providerRef", [providerRef]), Query.orderDesc("$createdAt"), Query.limit(2)];

  const result = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.payments,
    queries,
  });

  if (result.rows.length > 0 || !providerPaymentId) {
    return result.rows as PaymentRow[];
  }

  const legacyResult = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.payments,
    queries: [
      Query.equal("providerRef", [providerRef]),
      Query.orderDesc("$createdAt"),
      Query.limit(2),
    ],
  });

  return legacyResult.rows as PaymentRow[];
}

function normalizeAccessModel(
  value: string | null | undefined
): "free" | "paid" | "subscription" {
  if (value === "free" || value === "subscription") {
    return value;
  }

  return "paid";
}

function toNumberOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function findEnrollmentByUserAndCourse(
  tablesDB: TablesDbClient,
  userId: string,
  courseId: string
): Promise<EnrollmentRow | null> {
  const enrollments = await tablesDB.listRows({
    databaseId: APPWRITE_CONFIG.databaseId,
    tableId: APPWRITE_CONFIG.tables.enrollments,
    queries: [
      Query.equal("userId", [userId]),
      Query.equal("courseId", [courseId]),
      Query.limit(1),
    ],
  });

  return (enrollments.rows[0] as EnrollmentRow | undefined) ?? null;
}

export async function reconcileCoursePayment({
  tablesDB,
  providerRef,
  providerPaymentId,
  status,
  userId,
  courseId,
  accessModel,
  amount,
  currency,
  providerAmount,
  providerCurrency,
  providerStatus,
  allowTerminalRecovery,
}: {
  tablesDB: TablesDbClient;
  providerRef: string;
  providerPaymentId?: string | null;
  status: PaymentStatus;
  userId?: string | null;
  courseId?: string | null;
  accessModel?: string | null;
  amount?: number | null;
  currency?: string | null;
  // PAY-02: provider-reported charge (paise/currency) used for mismatch checks.
  providerAmount?: number | null;
  providerCurrency?: string | null;
  // PAY-03: provider payment status (e.g. "captured") asserted by the caller.
  providerStatus?: string | null;
  // PAY-03: permit failed->completed recovery (never out of "refunded").
  allowTerminalRecovery?: boolean;
}): Promise<{
    paymentId: string | null;
    courseId: string | null;
    courseSlug: string | null;
    enrollmentCreated: boolean;
    enrollmentUpdated: boolean;
    finalStatus: PaymentStatus | null;
    paymentFound: boolean;
    amountMismatch: boolean;
    transitionIgnored: boolean;
}> {
  const paymentRows = await findPaymentsByProviderRef(
    tablesDB,
    providerRef,
    providerPaymentId
  );
  if (paymentRows.length > 1) {
    console.warn(
      `[Payments] Multiple payment rows found for providerRef ${providerRef}. Using the newest row.`
    );
  }

  let existingPayment: PaymentRow | undefined = paymentRows[0];
  let paymentId: string | null = existingPayment?.$id ?? null;
  let currentStatus = normalizePaymentStatus(existingPayment?.status);
  let paymentFound = Boolean(existingPayment);
  const resolvedUserId =
    typeof existingPayment?.userId === "string" && existingPayment.userId.length > 0
      ? existingPayment.userId
      : userId ?? null;
  const resolvedCourseId =
    typeof existingPayment?.courseId === "string" && existingPayment.courseId.length > 0
      ? existingPayment.courseId
      : courseId ?? null;
  const localAmount = toNumberOrNull(existingPayment?.amount);
  const providerAmountValue =
    providerAmount === null || providerAmount === undefined
      ? null
      : toNumberOrNull(providerAmount);
  let resolvedAmount =
    localAmount ?? providerAmountValue ?? toNumberOrNull(amount) ?? null;
  const resolvedCurrency =
    typeof existingPayment?.currency === "string" && existingPayment.currency.length > 0
      ? existingPayment.currency
      : currency ?? "INR";
  let resolvedAccessModel = normalizeAccessModel(accessModel);
  let courseSlug: string | null = null;

  if (resolvedCourseId) {
    const course = (await tablesDB
      .getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.courses,
        rowId: resolvedCourseId,
      })
      .catch(() => null)) as CourseRow | null;

    if (course) {
      courseSlug =
        typeof course.slug === "string" && course.slug.length > 0 ? course.slug : course.$id;
      resolvedAccessModel = normalizeAccessModel(
        typeof course.accessModel === "string" ? course.accessModel : resolvedAccessModel
      );

      if (resolvedAmount === null) {
        // PAY-02: course.price fallback only when the course row was actually
        // found AND carries a numeric price. Never fabricate a 0 amount.
        const coursePrice = toNumberOrNull(course.price);
        if (coursePrice !== null) {
          resolvedAmount = Math.max(0, Math.round(coursePrice * 100));
        }
      }
    }
  }

  // PAY-02: provider-vs-local amount/currency mismatch blocks completion.
  // Only applies to "completed" transitions and only when BOTH amounts are
  // present (a missing local amount falls back to provider/course price).
  const localCurrency =
    typeof existingPayment?.currency === "string" && existingPayment.currency.length > 0
      ? existingPayment.currency.toUpperCase()
      : null;
  const providerCurrencyValue =
    typeof providerCurrency === "string" && providerCurrency.length > 0
      ? providerCurrency.toUpperCase()
      : null;
  const amountMismatch =
    status === "completed" &&
    localAmount !== null &&
    providerAmountValue !== null &&
    (Math.round(localAmount) !== Math.round(providerAmountValue) ||
      (localCurrency !== null &&
        providerCurrencyValue !== null &&
        localCurrency !== providerCurrencyValue));
  if (amountMismatch) {
    console.error("[Payments] amount mismatch — completion blocked", {
      providerRef,
      providerPaymentId: providerPaymentId ?? null,
      paymentId,
      localAmount,
      providerAmount: providerAmountValue,
      localCurrency,
      providerCurrency: providerCurrencyValue,
    });
  }

  // PAY-03: failed->completed recovery only when the caller asserts it AND
  // the provider payment is captured. "refunded" never recovers.
  const terminalRecovery =
    allowTerminalRecovery === true &&
    !amountMismatch &&
    (providerStatus === undefined || providerStatus === null || providerStatus === "captured") &&
    currentStatus === "failed" &&
    status === "completed";
  if (terminalRecovery) {
    console.warn("[Payments] terminal recovery failed->completed", {
      providerRef,
      providerPaymentId: providerPaymentId ?? null,
      paymentId,
      providerStatus: providerStatus ?? null,
    });
  }

  let transitionAccepted = existingPayment
    ? !amountMismatch && canTransitionPaymentStatus(currentStatus, status, terminalRecovery)
    : false;
  let finalStatus: PaymentStatus | null = existingPayment
    ? transitionAccepted
      ? status
      : currentStatus
    : null;
  let createdMissingPayment = false;

  if (!existingPayment) {
    // No local payment row (e.g., webhook arrived before create-order, or client never created one).
    // For completed payments with valid user/course, create the missing row so enrollment can follow.
    // PAY-02: never create a completed row with a silently-fabricated 0
    // amount. If no amount is resolvable (local/provider/course price), skip.
    if (status === "completed" && resolvedUserId && resolvedCourseId && resolvedAmount !== null) {
      try {
        const newId = ID.unique();
        await tablesDB.createRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.payments,
          rowId: newId,
          data: {
            userId: resolvedUserId,
            courseId: resolvedCourseId,
            amount: resolvedAmount as number,
            currency: resolvedCurrency,
            method: "razorpay",
            status: "completed",
            providerRef,
            providerPaymentId: providerPaymentId ?? null,
            createdAt: new Date().toISOString(),
          },
        });
        paymentId = newId;
        paymentFound = true;
        finalStatus = "completed";
        transitionAccepted = true;
        createdMissingPayment = true;
        // fabricate an existingPayment for downstream logic
        existingPayment = { $id: newId, userId: resolvedUserId, courseId: resolvedCourseId, status: "completed", amount: resolvedAmount as number, currency: resolvedCurrency } as PaymentRow;
        currentStatus = "completed";
      } catch (e) {
        console.warn(
          `[Payments] Failed to create missing payment row for providerRef ${providerRef}:`,
          e
        );
      }
      if (!createdMissingPayment) {
        console.warn(
          `[Payments] No local payment row existed for providerRef ${providerRef}; failed to create one.`
        );
      } else {
        console.warn(
          `[Payments] No local payment row existed for providerRef ${providerRef}; created one for enrollment.`
        );
      }
    } else {
      console.warn(
        `[Payments] Ignoring reconciliation for providerRef ${providerRef} because no local payment row exists.`
      );
    }
  } else if (!transitionAccepted) {
    if (!amountMismatch) {
      console.warn(
        `[Payments] Ignoring disallowed payment transition ${currentStatus ?? "unknown"} -> ${status} for providerRef ${providerRef}.`
      );
    }
  } else {
    const paymentData: Record<string, unknown> = {
      currency: resolvedCurrency,
    };

    if (
      typeof providerPaymentId === "string" &&
      providerPaymentId.length > 0 &&
      String(existingPayment.providerPaymentId ?? "") !== providerPaymentId
    ) {
      paymentData.providerPaymentId = providerPaymentId;
    }

    if (status !== currentStatus) {
      paymentData.status = status;
    }

    if (resolvedAmount !== null) {
      paymentData.amount = resolvedAmount;
    }

    if (
      (typeof existingPayment.userId !== "string" || existingPayment.userId.length === 0) &&
      typeof resolvedUserId === "string" &&
      resolvedUserId.length > 0
    ) {
      paymentData.userId = resolvedUserId;
    }

    if (
      (typeof existingPayment.courseId !== "string" || existingPayment.courseId.length === 0) &&
      typeof resolvedCourseId === "string" &&
      resolvedCourseId.length > 0
    ) {
      paymentData.courseId = resolvedCourseId;
    }

    if (Object.keys(paymentData).length > 0) {
      await tablesDB.updateRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.payments,
        rowId: existingPayment.$id,
        data: paymentData,
      });
    }
  }

  let enrollmentCreated = false;
  let enrollmentUpdated = false;

  // PAY-06: entitlement type recorded on the enrollment. A direct paid course
  // purchase is a "paid" entitlement even when the course's accessModel is
  // "subscription" (the purchase creates no subscriptions row, so recording
  // "subscription" + isActive would either grant permanent access via the
  // enrollment shortcut in access.ts or, once that shortcut is gated, deny a
  // paying user entirely). Subscription-derived enrollments (created by
  // subscription flows, accessModel "subscription", no paymentId) must NOT be
  // treated as permanent — see access.ts PAY-06 ordering.
  const enrollmentAccessModel =
    resolvedAccessModel === "subscription" ? "paid" : resolvedAccessModel;

  if (
    transitionAccepted &&
    resolvedUserId &&
    resolvedCourseId &&
    finalStatus === "completed"
  ) {
    const existingEnrollment = await findEnrollmentByUserAndCourse(
      tablesDB,
      resolvedUserId,
      resolvedCourseId
    );
    const nextPaymentId = paymentId ?? providerRef;

    if (existingEnrollment) {
      const nextStatus = String(existingEnrollment.status ?? "active") === "completed"
        ? "completed"
        : "active";

      const shouldUpdate =
        existingEnrollment.isActive === false ||
        String(existingEnrollment.paymentId ?? "") !== nextPaymentId ||
        String(existingEnrollment.accessModel ?? "") !== enrollmentAccessModel ||
        String(existingEnrollment.status ?? "active") !== nextStatus;

      if (shouldUpdate) {
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.enrollments,
          rowId: existingEnrollment.$id,
          data: {
            paymentId: nextPaymentId,
            accessModel: enrollmentAccessModel,
            isActive: true,
            status: nextStatus,
          },
        });
        enrollmentUpdated = true;
      }
    } else {
      await tablesDB.createRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.enrollments,
        rowId: ID.unique(),
        data: {
          userId: resolvedUserId,
          courseId: resolvedCourseId,
          enrolledAt: new Date().toISOString(),
          paymentId: nextPaymentId,
          accessModel: enrollmentAccessModel,
          isActive: true,
          completedLessons: 0,
          progress: 0,
          completedAt: "",
          status: "active",
        },
      });
      enrollmentCreated = true;
    }
  } else if (
    transitionAccepted &&
    resolvedUserId &&
    resolvedCourseId &&
    (finalStatus === "failed" || finalStatus === "refunded")
  ) {
    const existingEnrollment = await findEnrollmentByUserAndCourse(
      tablesDB,
      resolvedUserId,
      resolvedCourseId
    );

    if (existingEnrollment) {
      const nextPaymentId = paymentId ?? providerRef;
      const shouldUpdate =
        isEnrollmentActive(existingEnrollment) ||
        String(existingEnrollment.paymentId ?? "") !== nextPaymentId ||
        String(existingEnrollment.accessModel ?? "") !== enrollmentAccessModel;

      if (shouldUpdate) {
        await tablesDB.updateRow({
          databaseId: APPWRITE_CONFIG.databaseId,
          tableId: APPWRITE_CONFIG.tables.enrollments,
          rowId: existingEnrollment.$id,
          data: {
            paymentId: nextPaymentId,
            accessModel: enrollmentAccessModel,
            isActive: false,
            status: "cancelled",
          },
        });
        enrollmentUpdated = true;
      }
    }
  }

  return {
    paymentId,
    courseId: resolvedCourseId,
    courseSlug,
    enrollmentCreated,
    enrollmentUpdated,
    finalStatus,
    paymentFound,
    amountMismatch,
    transitionIgnored: Boolean(existingPayment && !amountMismatch && !transitionAccepted && finalStatus !== status),
  };
}
