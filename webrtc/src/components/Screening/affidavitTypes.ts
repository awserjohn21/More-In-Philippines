export type AffidavitStatus = "pending" | "approved" | "rejected";

export interface CreateAffidavitSubmissionRequest {
  npub?: string;
  affidavit_key: string;
  id_card_key: string;
  full_name: string;
  country: string;
  address: string;
  lawyer_registry_website: string;
}

export interface AffidavitScreeningSubmission {
  id: number;
  lawyer_id?: number | null;
  affidavit_key: string;
  id_card_key: string;
  full_name: string;
  country: string;
  address: string;
  lawyer_registry_website: string;
  status: AffidavitStatus;
  reviewer_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  classification_label?: string | null;
  classification_confidence?: number | null;
  compliance_fields?: Record<string, boolean | null> | null;
  processing_state?: string | null;
}
