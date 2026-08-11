/** Single source of truth for ticket shapes shared by the board (TechAdminDashboard.tsx), the
 * detail modal (TicketDetailModal.tsx) and the deadline calendar (TicketDeadlineCalendar.tsx).
 * Field sets mirror the Rust structs in support_ticket.rs — keep field order identical so
 * drift between the two is easy to spot at a glance. */

import type { ClientLogEntry } from "../ErrorHandling/clientLogBuffer";

export type TicketBucket = "free" | "ongoing" | "resolved" | "escalated";
export type TicketStatus = "free" | "ongoing" | "resolved" | "escalated";
export type TicketSeverity = "critical" | "grave" | "serious" | "normal" | "minor" | "wishlist";
export type TicketAction = "claim" | "unclaim" | "resolve" | "escalate" | "reassign";

/** Mirrors VALID_URGENCIES in support_ticket.rs. */
export type EscalationUrgency = "low" | "medium" | "high" | "critical";
export type EscalationDeliveryStatus = "github_issue" | "logged_fallback" | "failed";

export const ESCALATION_URGENCIES: { value: EscalationUrgency; label: string }[] = [
  { value: "critical", label: "Critical — maintainers should drop everything" },
  { value: "high", label: "High — needs attention today" },
  { value: "medium", label: "Medium — next maintenance window" },
  { value: "low", label: "Low — backlog" },
];

export const SEVERITY_COLOR: Record<string, "error" | "warning" | "info" | "default"> = {
  critical: "error",
  grave: "error",
  serious: "warning",
  normal: "info",
  minor: "default",
  wishlist: "default",
};

/** Hex variant for the FullCalendar chips, which can't take MUI palette keys. */
export const SEVERITY_HEX: Record<string, string> = {
  critical: "#dc2626",
  grave: "#ea580c",
  serious: "#f59e0b",
  normal: "#3b82f6",
  minor: "#94a3b8",
  wishlist: "#94a3b8",
};

/** One server-side log line, snapshotted by create_ticket from the Rust ring buffer. */
export interface ServerLogEntry {
  ts: string;
  level: string;
  target?: string;
  message: string;
}

/** The narrowed shape of the `attached_logs` JSONB column, once validated. */
export interface AttachedLogs {
  mode: "latest_error" | "last_20";
  collected_at: string;
  client: ClientLogEntry[];
  server: ServerLogEntry[];
}

/** Full ticket row — mirrors TICKET_COLUMNS / TicketItem in support_tickets.rs. Returned by
 * `create_ticket` and `GET /api/tickets/{id}`. The board listing uses TicketListItem instead,
 * which omits the two heavy JSONB payloads below. */
export interface TicketItem {
  id: number;
  title: string;
  body: string;
  /** null once the reporter's account has been deleted (migration 022, ON DELETE SET NULL). */
  reporter_user_id: number | null;
  reporter_role: string;
  is_urgent: boolean;
  status: TicketStatus;
  assignee_tech_admin_id: number | null;
  screenshot_key: string | null;
  /** Legacy pasted log blob (pre-revamp). Superseded by attached_logs. */
  log_text: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
  escalated_at: string | null;
  escalated_by_tech_admin_id: number | null;
  escalation_title: string | null;
  escalation_body: string | null;
  escalation_urgency: string | null;
  escalation_delivery_status: string | null;
  escalation_reference_url: string | null;
  needs_attention: boolean;
  severity: TicketSeverity;
  due_date: string | null;
  diagnostic_context: Record<string, unknown> | null;
  /** Free-form JSONB, untrusted, null on pre-revamp rows. Narrow with parseAttachedLogs. */
  attached_logs: unknown;
  created_at: string;
  updated_at: string;
}

/** Board/calendar listing row — mirrors TICKET_LIST_COLUMNS / TicketListItem in
 * support_tickets.rs. The two heavy JSONB payloads are replaced by presence booleans; fetch
 * GET /api/tickets/{id} for the payloads themselves. */
export interface TicketListItem {
  id: number;
  title: string;
  body: string;
  reporter_user_id: number | null;
  reporter_role: string;
  is_urgent: boolean;
  status: TicketStatus;
  assignee_tech_admin_id: number | null;
  screenshot_key: string | null;
  log_text: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
  escalated_at: string | null;
  escalated_by_tech_admin_id: number | null;
  escalation_title: string | null;
  escalation_body: string | null;
  escalation_urgency: string | null;
  escalation_delivery_status: string | null;
  escalation_reference_url: string | null;
  needs_attention: boolean;
  severity: TicketSeverity;
  due_date: string | null;
  has_diagnostic_context: boolean;
  has_attached_logs: boolean;
  created_at: string;
  updated_at: string;
}

export interface TicketEscalationHistoryItem {
  id: number;
  ticket_id: number;
  escalated_by_tech_admin_id: number | null;
  title: string;
  body: string;
  urgency: string;
  delivery_status: string;
  reference_url: string | null;
  created_at: string;
}

function isClientLogEntry(v: unknown): v is ClientLogEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e.message === "string" && typeof e.ts === "string" && typeof e.level === "string";
}

function isServerLogEntry(v: unknown): v is ServerLogEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return typeof e.message === "string" && typeof e.ts === "string" && typeof e.level === "string";
}

/** Runtime narrowing for the untrusted `attached_logs` JSONB blob. Returns null on any shape
 * mismatch rather than throwing — a malformed or legacy payload must never break the modal.
 * Non-conforming entries within `client`/`server` are filtered out rather than rejecting the
 * whole envelope. */
export function parseAttachedLogs(value: unknown): AttachedLogs | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;

  if (v.mode !== "latest_error" && v.mode !== "last_20") return null;
  if (typeof v.collected_at !== "string") return null;

  const client = Array.isArray(v.client) ? v.client.filter(isClientLogEntry) : [];
  const server = Array.isArray(v.server) ? v.server.filter(isServerLogEntry) : [];

  return { mode: v.mode, collected_at: v.collected_at, client, server };
}
