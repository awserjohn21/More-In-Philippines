import api from "../Utils/apiClient";
import { AffidavitScreeningSubmission, CreateAffidavitSubmissionRequest } from "./affidavitTypes";
import { validateAndCompress, ImagePreset } from "../Utils/imageUtils";

// PresignedUploadResponse interface preserved in commented S3 block below — restore alongside it.

/**
 * Uploads a file (affidavit scan or ID card image) and returns the stored key.
 *
 * TEMPORARY — AWS S3 DISABLED:
 * The S3 path below is the production flow. It is preserved intact so that restoring
 * AWS credentials is a one-line switch (swap the return statement). While AWS is
 * unavailable, files are compressed and encoded as base64 data URLs stored directly
 * in PostgreSQL. The backend inference worker detects the "data:" prefix and decodes
 * the bytes in-process rather than downloading from S3.
 *
 * To re-enable S3: delete the PostgreSQL block below and uncomment the S3 block.
 * Also remove the imageUtils import above (compression is still useful pre-S3-upload
 * to reduce storage costs — keep validateAndCompress, just pass it before the PUT).
 */
export async function uploadAffidavitFile(file: File, preset: ImagePreset = "affidavit"): Promise<string> {
  // ── PostgreSQL placeholder (active): compress then encode as base64 data URL ─
  return validateAndCompress(file, preset);

  // ── AWS S3 path (restore when credentials are active) ────────────────────────
  // const fileType = file.type || "image/jpeg";
  // const uploadRes = await api.post<PresignedUploadResponse>("/api/affidavit_upload", { file_type: fileType });
  // await axios.put(uploadRes.data.upload_url, file, { headers: { "Content-Type": fileType } });
  // return uploadRes.data.file_key;
}

/** Creates a new affidavit screening submission. */
export async function createAffidavitSubmission(payload: CreateAffidavitSubmissionRequest): Promise<AffidavitScreeningSubmission> {
  const response = await api.post<AffidavitScreeningSubmission>("/affidavit_screening/submissions", payload);
  return response.data;
}

/** Lists the current lawyer's affidavit submissions with optional status filter. */
export async function listAffidavitSubmissions(npub: string, status?: string): Promise<AffidavitScreeningSubmission[]> {
  const response = await api.get<AffidavitScreeningSubmission[]>("/affidavit_screening/submissions", {
    params: { npub, status },
  });
  return response.data;
}

/** Fetches a single affidavit submission by ID. */
export async function getAffidavitSubmission(id: number): Promise<AffidavitScreeningSubmission> {
  const response = await api.get<AffidavitScreeningSubmission>(`/affidavit_screening/submissions/${id}`);
  return response.data;
}

export interface LawyerApprovalStatus {
  approval_status: string;
  rejection_feedback: string | null;
}

/** Fetches the caller's own human review decision (source of truth — distinct from
 * an individual submission's own AI-screening `status` field), including
 * `rejection_feedback`. Bearer-authed and self-scoped — identity comes from the token,
 * not a client-supplied npub. The public `GET /api/lawyers/approval-status?npub=` route
 * (used for unauthenticated polling, e.g. MIL - Offline mobile) only returns the bare
 * `approval_status` — it deliberately does not expose `rejection_feedback`. */
export async function getLawyerApprovalStatus(): Promise<LawyerApprovalStatus> {
  const response = await api.get<LawyerApprovalStatus>("/api/lawyers/my-approval-status");
  return response.data;
}
