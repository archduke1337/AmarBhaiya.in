/**
 * Base URL of the app deployment (apps/app on app.amarbhaiya.in).
 * The public site links here for login/register/dashboard/instructor —
 * those routes do not exist on this domain anymore.
 * Override per environment with NEXT_PUBLIC_DASHBOARD_URL.
 */
export const DASHBOARD_URL = (
  process.env.NEXT_PUBLIC_DASHBOARD_URL ?? "https://app.amarbhaiya.in"
).replace(/\/$/, "");

export function dashboardPath(path: string): string {
  return `${DASHBOARD_URL}${path.startsWith("/") ? path : `/${path}`}`;
}
