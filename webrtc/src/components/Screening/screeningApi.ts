import axios from "axios";
import api from "../Utils/apiClient";
import { CreateSubmissionRequest, LawyerOption, RetentionPolicy, ScreeningSubmission, ScreeningStatus, UpdateDecisionRequest } from "./types";
import { FORM_RETENTION_DAYS, LegacyApproval } from "./queueRows";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

/** Uploads an image via the presigned upload flow and returns the stored key — always
 * goes to the platform's managed cloud storage, never a user-configurable Blossom server. */
export async function uploadScreeningImage(file: File): Promise<string> {
  const fileType = file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/pro_bono_upload", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, file, {
    headers: { "Content-Type": fileType },
  });
  return uploadRes.data.file_key;
}

/** Creates a new screening submission with pending status on the backend placeholder endpoint. */
export async function createScreeningSubmission(payload: CreateSubmissionRequest): Promise<ScreeningSubmission> {
  const response = await api.post<ScreeningSubmission>("/screening/submissions", payload);
  return response.data;
}

/** Lists submissions with optional role and status filters. */
export async function listScreeningSubmissions(role: "client" | "lawyer", status?: ScreeningStatus): Promise<ScreeningSubmission[]> {
  const response = await api.get<ScreeningSubmission[]>("/screening/submissions", {
    params: {
      role,
      status,
    },
  });
  return response.data;
}

/** Updates a submission status from lawyer review actions. */
export async function updateScreeningDecision(submissionId: number, payload: UpdateDecisionRequest): Promise<ScreeningSubmission> {
  const response = await api.post<ScreeningSubmission>(`/screening/submissions/${submissionId}/decision`, payload);
  return response.data;
}

/** Stamps that the lawyer has saved an approved form's files. Idempotent: a repeat call keeps
 *  the first save time rather than resetting it. */
export async function markFormDownloaded(submissionId: number): Promise<void> {
  await api.post(`/screening/submissions/${submissionId}/downloaded`, {});
}

/** The real retention window and whether the sweep enforcing it is enabled here, so the expiry
 *  countdown never hardcodes a number the backend might disagree with or isn't acting on. */
export async function fetchRetentionPolicy(): Promise<RetentionPolicy> {
  const response = await api.get<RetentionPolicy>("/screening/submissions/retention");
  return response.data;
}

/** `fetchRetentionPolicy`, but a failed call falls back to the 7-day default with the sweep
 *  assumed on: a transient API error must never silently hide a real deadline. */
export async function fetchRetentionPolicyOrDefault(): Promise<RetentionPolicy> {
  try {
    return await fetchRetentionPolicy();
  } catch {
    return { enabled: true, retention_days: FORM_RETENTION_DAYS };
  }
}

/** Fetches the list of registered lawyers for use in dropdowns. */
export async function fetchLawyers(): Promise<LawyerOption[]> {
  const response = await api.get<LawyerOption[]>("/db_api/lawyers");
  return response.data;
}

/** Legacy pro-bono requests from the `approval` table, shown in the same review queue. */
export async function listLegacyApprovals(): Promise<LegacyApproval[]> {
  const response = await api.get("/db_api/approvals");
  // Accept both shapes: the page this replaced tolerated `{ approvals: [...] }` as well.
  const raw = response.data;
  return Array.isArray(raw) ? raw : (raw?.approvals ?? []);
}

export async function decideLegacyApproval(
  approvalId: number,
  status: "approved" | "rejected",
): Promise<void> {
  const action = status === "approved" ? "approve" : "reject";
  await api.post(`/db_api/approvals/${approvalId}/${action}`, {});
}
