import axios from "axios";
import api from "../Utils/apiClient";
import { useNostrState } from "../States/NostrStates";
import { uploadMedia } from "../Utils/mediaUpload";
import { CreateSubmissionRequest, LawyerOption, ScreeningSubmission, ScreeningStatus, UpdateDecisionRequest } from "./types";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

/** Uploads an image via the presigned S3 flow and returns the stored key. */
async function uploadScreeningImageS3(file: File): Promise<string> {
  const fileType = file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/pro_bono_upload", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, file, {
    headers: { "Content-Type": fileType },
  });
  return uploadRes.data.file_key;
}

/** Uploads an image to the user's configured media server (Blossom by default, S3 if selected). */
export async function uploadScreeningImage(file: File): Promise<string> {
  const { serverType } = useNostrState.getState();
  return serverType === "s3" ? uploadScreeningImageS3(file) : uploadMedia(file);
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
