import "server-only";

/**
 * @amarbhaiya/server — shared backend layer for apps/site and apps/app.
 * Prefer subpath imports (@amarbhaiya/server/appwrite/auth,
 * @amarbhaiya/server/payments/razorpay, ...) over this barrel so each app
 * only pulls the modules it actually uses.
 */
export {};
