"use server";


import {
  createForumReplyAction,
  deleteForumReplyAction,
  deleteForumThreadAction,
  deleteOwnForumReplyAction,
  editForumReplyAction,
  editForumThreadAction,
  lockThreadAction,
  unlockThreadAction,
} from "../community";

export async function createForumReplyFormAction(formData: FormData): Promise<void> {
  await createForumReplyAction(formData);
}

export async function deleteForumReplyFormAction(formData: FormData): Promise<void> {
  await deleteForumReplyAction(formData);
}

export async function lockThreadFormAction(formData: FormData): Promise<void> {
  await lockThreadAction(formData);
}

export async function unlockThreadFormAction(formData: FormData): Promise<void> {
  await unlockThreadAction(formData);
}

export async function editForumThreadFormAction(formData: FormData): Promise<void> {
  await editForumThreadAction(formData);
}

export async function deleteForumThreadFormAction(formData: FormData): Promise<void> {
  await deleteForumThreadAction(formData);
}

export async function editForumReplyFormAction(formData: FormData): Promise<void> {
  await editForumReplyAction(formData);
}

export async function deleteOwnForumReplyFormAction(formData: FormData): Promise<void> {
  await deleteOwnForumReplyAction(formData);
}
