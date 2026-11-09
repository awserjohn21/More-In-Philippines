import axios from "axios";
import api from "../Utils/apiClient";
import { AffidavitScreeningSubmission, CreateAffidavitSubmissionRequest } from "./affidavitTypes";
import { validateAndCompress, ImagePreset } from "../Utils/imageUtils";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

/** Compresses then uploads a file (affidavit scan or ID card image) via the presigned
 * upload flow and returns the stored key — these are onboarding identity documents, so
 * they go to the dedicated identity-document bucket, not the shared case-document one
 * used by pro-bono docs, screening images, and payment proofs. */
export async function uploadAffidavitFile(file: File, preset: ImagePreset = "affidavit"): Promise<string> {
  const compressed = await validateAndCompress(file, preset); // data: URL — decode to Blob for the PUT
  const blob = await (await fetch(compressed)).blob();
  const fileType = blob.type || file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/identity_upload_url", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, blob, { headers: { "Content-Type": fileType } });
  return uploadRes.data.file_key;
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

/** Must match MAX_AFFIDAVIT_ATTEMPTS in affidavit_screening.rs — server-side is the
 * real enforcement; this only drives the client-side messaging. The parity test compares it
 * against the Rust source directly. */
export const MAX_AFFIDAVIT_ATTEMPTS = 5;

const PART_WORDS: Record<string, string> = {
  affidavit: "your affidavit",
  id_card: "your ID card",
  details: "your details",
};

/** "Change: your affidavit and ID card", or null when the reviewer named no part. */
export function changeLine(parts: string[] | null | undefined): string | null {
  const words = (parts ?? []).map((p) => PART_WORDS[p]).filter(Boolean);
  if (words.length === 0) return null;
  // "your affidavit and your ID card" reads as two owners; keep the first "your" only.
  const rest = words.slice(1).map((w) => w.replace(/^your /, ""));
  const all = [words[0], ...rest];
  const joined = all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
  return `Change: ${joined}`;
}

export interface LawyerApprovalStatus {
  approval_status: string;
  rejection_feedback: string | null;
  /** What the reviewer asked to change; set only while rejected, absent from older servers. */
  resubmit_parts?: string[] | null;
}

/** Fetches the caller's own human review decision (source of truth — distinct from
 * an individual submission's own AI-screening `status` field), including
 * `rejection_feedback`. Bearer-authed and self-scoped — identity comes from the token,
 * not a client-supplied npub. The public `GET /api/lawyers/approval-status?npub=` route
 * (used for unauthenticated polling, e.g. MoreInLaw - Offline mobile) only returns the bare
 * `approval_status` — it deliberately does not expose `rejection_feedback`. */
export async function getLawyerApprovalStatus(): Promise<LawyerApprovalStatus> {
  const response = await api.get<LawyerApprovalStatus>("/api/lawyers/my-approval-status");
  return response.data;
}
