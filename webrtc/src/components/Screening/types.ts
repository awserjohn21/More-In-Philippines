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
  pro_bono_code?: string | null;
  /**
   * The filled-in pro-bono form. `unknown`, not a typed shape: the form belongs to the
   * submission flow and will churn while it is built, so readers must narrow it themselves
   * rather than trust a type that can silently go stale. Absent/null on a plain certificate
   * submission, which is how the two are told apart.
   */
  form_data?: unknown;
  /** The signed declaration's own column; the document endpoint only serves tracked keys. */
  signed_declaration_key?: string | null;
  /** Set at the decision; the form is hard-deleted `FORM_RETENTION_DAYS` after it. */
  form_soft_deleted_at?: string | null;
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
  /** Storage key of the signed, printed declaration, when one was uploaded. */
  signed_declaration_key?: string;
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
