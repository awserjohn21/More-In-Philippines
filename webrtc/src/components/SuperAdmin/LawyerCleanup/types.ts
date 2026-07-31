export interface InactiveLawyer {
  user_id: number;
  npub: string;
  approval_status: string;
  full_name: string | null;
  created_at: string; // ISO date string
  last_login_at: string | null; // ISO date string
  last_activity_at: string;
  inactive_days: number | null;
}