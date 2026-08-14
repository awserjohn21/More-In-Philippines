import axios from "axios";
import api from "../Utils/apiClient";
import { CreateSubmissionRequest, LawyerOption, ScreeningSubmission, ScreeningStatus, UpdateDecisionRequest } from "./types";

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

/** Fetches the list of registered lawyers for use in dropdowns. */
export async function fetchLawyers(): Promise<LawyerOption[]> {
  const response = await api.get<LawyerOption[]>("/db_api/lawyers");
  return response.data;
}
