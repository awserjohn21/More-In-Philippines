import api from '../../Utils/apiClient';

/** Wire contract of `/api/superadmin/lawyers/lost_key_reports` (`api/lost_key_reports.rs`). */
export type LostKeyStatus = 'pending' | 'reinstated' | 'moved' | 'declined';

/** The queue's filters; `approved` groups reinstated + moved. */
export type LostKeyFilter = 'pending' | 'approved' | 'declined';

export interface LostKeyReportItem {
  id: number;
  user_id: number;
  lawyer_name: string | null;
  current_npub: string;
  reported_npub: string;
  reported_at: string;
  status: LostKeyStatus;
  decided_at: string | null;
  decided_by: { npub: string; name: string | null } | null;
  new_npub: string | null;
  decision_note: string | null;
}

export interface LostKeyBooking {
  slot_id: number;
  client_id: number;
  start_time: string;
  end_time: string;
  status: string;
}

export interface LostKeyAuditEntry {
  id: number;
  occurred_at: string;
  event_type: string;
  severity: string;
  message: string;
  actor_npub: string | null;
  actor_role: string | null;
}

export interface LostKeyLinkCandidate {
  npub: string;
  name: string | null;
  submission_id: number;
  submitted_at: string;
}

export interface LostKeyReportDetail extends LostKeyReportItem {
  affected: {
    upcoming_bookings: LostKeyBooking[];
    /** Slots awaiting payment confirmation, and refunds not yet settled or cancelled. */
    payments: { pending_slots: number; open_refunds: number };
    /** Conversations that hold at least one message. */
    open_chats: number;
  };
  audit: LostKeyAuditEntry[];
  link_candidates: LostKeyLinkCandidate[];
}

const BASE = '/api/superadmin/lawyers/lost_key_reports';

/** The id can come from the address bar; only digits may reach the API path. */
function reportPath(id: number | string): string {
  const s = String(id);
  if (!/^\d+$/.test(s)) throw new Error('Invalid report id');
  return `${BASE}/${s}`;
}

export async function fetchLostKeyReports(status: LostKeyFilter | 'all'): Promise<LostKeyReportItem[]> {
  const { data } = await api.get<LostKeyReportItem[]>(BASE, { params: { status } });
  return data;
}

export async function fetchLostKeyReport(id: number | string): Promise<LostKeyReportDetail> {
  const { data } = await api.get<LostKeyReportDetail>(reportPath(id));
  return data;
}

export async function reinstateLostKeyReport(id: number, note?: string): Promise<LostKeyReportItem> {
  const { data } = await api.post<LostKeyReportItem>(`${reportPath(id)}/reinstate`, { note: note || undefined });
  return data;
}

export async function declineLostKeyReport(id: number, note?: string): Promise<LostKeyReportItem> {
  const { data } = await api.post<LostKeyReportItem>(`${reportPath(id)}/decline`, { note: note || undefined });
  return data;
}

/** Where the queue lives; declared before `/superadmin/lawyers/:npub` in Routes.tsx. */
export const LOST_KEYS_PATH = '/superadmin/lawyers/lost-keys';

export const STATUS_LABEL: Record<LostKeyStatus, string> = {
  pending: "Pending",
  reinstated: "Reinstated",
  moved: "Moved to new key",
  declined: "Declined",
};

export function statusColor(s: LostKeyStatus): "warning" | "success" | "default" | "error" {
  if (s === "pending") return "warning";
  if (s === "declined") return "error";
  return "success";
}

export function shortNpub(npub: string): string {
  return `${npub.slice(0, 12)}…${npub.slice(-4)}`;
}
