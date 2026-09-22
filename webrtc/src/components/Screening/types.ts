export type ScreeningStatus = "pending" | "approved" | "rejected";

export interface ScreeningSubmission {
  id: number;
  client_id?: number;
  client_npub?: string | null;
  lawyer_id: number;
  certificate_key: string;
  status: ScreeningStatus;
  reviewer_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  ocr_text?: string | null;
  classification_label?: string | null;
  classification_confidence?: number | null;
  processing_state?: string | null;
  pro_bono_code?: string | null;
  /**
   * The filled-in pro-bono form. `unknown`, not a typed shape: the form belongs to the
   * submission flow and will churn while it is built, so readers must narrow it themselves
   * rather than trust a type that can silently go stale. Absent/null on a plain certificate
   * submission, which is how the two are told apart.
   */
  form_data?: unknown;
}

export interface CreateSubmissionRequest {
  lawyer_id: number;
  certificate_key: string;
  note?: string;
  /**
   * Filled-out Qualified Beneficiary Declaration, omitted for a plain certificate
   * submission. `unknown` for the same reason `ScreeningSubmission.form_data` is: the shape
   * belongs to the form and will churn, and the backend stores it without deserialising.
   */
  form_data?: unknown;
}

export interface UpdateDecisionRequest {
  status: "approved" | "rejected";
  reviewer_notes?: string;
}

export interface LawyerOption {
  id: number;
  npub: string;
  name?: string;
  picture?: string;  // Nostr kind-0 meta.picture; undefined when not set
}
