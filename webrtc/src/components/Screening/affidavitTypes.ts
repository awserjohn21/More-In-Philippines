export type AffidavitStatus = "pending" | "approved" | "rejected";

// ── Seal detection types ──
export type SealDetectionStatus = "Detected" | "Uncertain" | "NotDetected";

export interface SealDetectionResult {
  status: SealDetectionStatus;
  confidence: number; // 0.0 to 1.0
  reason: string;
}

export interface CreateAffidavitSubmissionRequest {
  npub?: string;
  affidavit_key: string;
  id_card_key: string;
  full_name: string;
  country: string;
  address: string;
  lawyer_registry_website?: string;
  /** Set only when IBP (or an equivalent registry) verification actually succeeded. */
  verified_registry_url?: string;
  /** The live-check selfie and its face-match distance against the reference photo.
   * Sent at create time because the submission is only created once the face match
   * passes — see submitAffidavit in faceVerification.tsx. */
  selfie_key?: string;
  face_match_distance?: number;
}

export interface AffidavitScreeningSubmission {
  id: number;
  lawyer_id?: number | null;
  affidavit_key: string;
  id_card_key: string;
  full_name: string;
  country: string;
  address: string;
  lawyer_registry_website?: string | null;
  status: AffidavitStatus;
  reviewer_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  classification_label?: string | null;
  classification_confidence?: number | null;
  compliance_fields?: Record<string, boolean | null> | null;
  // ── Seal detection metadata ──
  seal_detection?: SealDetectionResult | null;
  processing_state?: string | null;
  face_match_distance?: number | null;
  verified_registry_url?: string | null;
}
