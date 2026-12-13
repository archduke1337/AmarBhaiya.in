"use server";


import {
  issueCertificateAction,
} from "../certificate";
import type { ActionResult } from "@/lib/errors/action-result";

export async function issueCertificateFormAction(
  formData: FormData
): Promise<ActionResult<{ certificateId: string }>> {
  return issueCertificateAction(formData);
}
