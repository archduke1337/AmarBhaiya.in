/**
 * Site-local form wrapper (commerce stays on the public site, PW-style):
 * free-course enrollment from the public course page.
 * The full wrapper set (admin enroll, lesson completion) lives in
 * apps/app/src/server/actions/enrollment-form-wrapper.ts.
 */
"use server";

import { enrollInCourseAction } from "@/server/actions/enroll";

/**
 * Form-compatible wrapper that discards the ActionResult return.
 * Next.js <form action={...}> requires Promise<void>.
 */
export async function enrollInCourseFormAction(
  formData: FormData
): Promise<void> {
  await enrollInCourseAction(formData);
}
