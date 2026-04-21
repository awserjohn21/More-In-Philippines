import axios from "axios";
import api from "../Utils/apiClient";
import { AffidavitScreeningSubmission, CreateAffidavitSubmissionRequest } from "./affidavitTypes";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

/** Uploads a file (affidavit scan or ID card image) via presigned S3 and returns the stored key. */
export async function uploadAffidavitFile(file: File): Promise<string> {
  const fileType = file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/affidavit_upload", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, file, {
    headers: { "Content-Type": fileType },
  });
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
