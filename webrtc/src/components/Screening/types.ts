export type ScreeningStatus = "pending" | "approved" | "rejected";

export interface ScreeningSubmission {
  id: number;
  client_id?: number;
  client_npub?: string | null;
  lawyer_id: number;
  /** Null for a request from outside the Philippines, which needs no certificate. */
  certificate_key: string | null;
  status: ScreeningStatus;
  reviewer_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  ocr_text?: string | null;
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
  /** When the lawyer first saved this form's files. Null means still unsaved. */
  form_downloaded_at?: string | null;
  /** The client's country when asking, two letters. */
  client_country?: string | null;
  location_check?: LocationCheck | null;
  /** Why the client asks; given instead of a certificate outside the Philippines. */
  reason?: string | null;
  /** Whether the lawyer lets this client message them (Allow chat). */
  chat_allowed?: boolean;
  /** The approval's code was spent: booked, or the booking was cancelled since. */
  code_used?: boolean;
}

/** Whether the client's device was in the Philippines when asking; never a position. */
export type LocationCheck = "in_philippines" | "outside_philippines" | "not_checked";

export interface CreateSubmissionRequest {
  lawyer_id: number;
  /** Required in the Philippines; outside it, `reason` is required instead. */
  certificate_key?: string;
  reason?: string;
  location_check?: LocationCheck;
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

/** Whether the retention sweep is actually running on this deployment, and its real window —
 *  `GET /screening/submissions/retention`. Read instead of assuming the sweep is on. */
export interface RetentionPolicy {
  enabled: boolean;
  retention_days: number;
}

export interface LawyerOption {
  id: number;
  npub: string;
  name?: string;
  picture?: string;  // Nostr kind-0 meta.picture; undefined when not set
}
