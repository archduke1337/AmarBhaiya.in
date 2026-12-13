"use server";


import {
  sendNotificationAction,
  broadcastNotificationAction,
  sendNotificationToRoleAction,
} from "../notifications";

export async function sendNotificationFormAction(formData: FormData): Promise<void> {
  await sendNotificationAction(formData);
}

export async function broadcastNotificationFormAction(formData: FormData): Promise<void> {
  await broadcastNotificationAction(formData);
}

export async function sendNotificationToRoleFormAction(formData: FormData): Promise<void> {
  await sendNotificationToRoleAction(formData);
}
