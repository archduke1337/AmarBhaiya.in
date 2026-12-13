"use server";


import {
  updateInstructorCourseAction,
  updateCourseVisibilityAction,
  updateUserRoleAction,
  setUserStatusAction,
  revokeUserSessionsAction,
} from "../operations";

export async function updateInstructorCourseFormAction(formData: FormData): Promise<void> {
  await updateInstructorCourseAction(formData);
}

export async function updateCourseVisibilityFormAction(formData: FormData): Promise<void> {
  await updateCourseVisibilityAction(formData);
}

export async function updateUserRoleFormAction(formData: FormData): Promise<void> {
  await updateUserRoleAction(formData);
}

export async function setUserStatusFormAction(formData: FormData): Promise<void> {
  await setUserStatusAction(formData);
}

export async function revokeUserSessionsFormAction(formData: FormData): Promise<void> {
  await revokeUserSessionsAction(formData);
}
