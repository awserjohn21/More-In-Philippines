import { differenceInCalendarDays, startOfDay } from "date-fns";
import { LocationCheck, ScreeningStatus, ScreeningSubmission } from "./types";
import { countryWithFlag } from "../Utils/countryChoice";

/**
 * Normalises the two eligibility tables into one queue row.
 *
 * `screening_submissions` = certificate of indigency, AI-screened, has a client_id.
 * `approval` = legacy pro bono, two documents, no AI, no applicant column.
 * Both ask the lawyer the same approve/reject question, so they share one inbox.
 */

export type QueueRowSource = "submission" | "legacy_approval";

export interface QueueRow {
  /**
   * The DataGrid's row id. Must be source-prefixed: the two tables have independent id
   * sequences, so a bare id would collapse `approval` 7 and `screening_submissions` 7 into one row.
   */
  key: string;
  source: QueueRowSource;
  /** Id within this row's own table — what the decision endpoints take. */
  id: number;
  status: ScreeningStatus;
  createdAt: string | null;
  /** Always null for legacy rows: `approval` has no client column. */
  clientId: number | null;
  /** Joined from `users`. Null for legacy rows, and for a backend predating the join. */
  clientNpub: string | null;
  /**
   * The submission carries a filled-in pro-bono form (`form_data IS NOT NULL`) rather than
   * being a bare certificate upload. Derived from presence alone — there is deliberately no
   * `kind` column that could disagree with the data it describes.
   */
  hasForm: boolean;
  /**
   * The form's contents, carried through unread. A reviewer cannot verify an application they
   * cannot see, so the row keeps the whole blob rather than just the `hasForm` flag derived
   * from it; `unknown` because the shape is the submission flow's to define and change.
   */
  formData: unknown;
  /** One key for a submission, up to two for a legacy approval. */
  documentKeys: string[];
  /** Tracked server-side, so the document endpoint will serve it. */
  signedDeclarationKey: string | null;
  /** When the form was soft-deleted (the decision); null if it was never stamped. */
  formDeletedAt: string | null;
  /** When the lawyer first saved this form's files; null means still unsaved. */
  formDownloadedAt: string | null;
  reviewerNotes: string | null;
  /**
   * A Pro Bono request from outside the Philippines (migration 113): no certificate, so the
   * lawyer weighs the client's country, whether their device was in the Philippines when they
   * asked, and their reason. All null on older rows and legacy approvals.
   */
  withoutCertificate: boolean;
  clientCountry: string | null;
  locationCheck: LocationCheck | null;
  reason: string | null;
  /** Whether the lawyer lets this client message them. False for legacy rows, which have none. */
  chatAllowed: boolean;
}

/** A legacy `approval` row as `GET /db_api/approvals` returns it. */
export interface LegacyApproval {
  id: number;
  lawyer_id: number;
  document1?: string | null;
  document2?: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * `approval.status` is an unconstrained varchar(255), so anything unrecognised falls back to
 * pending — an undecided row must stay visible rather than be filtered out of the queue.
 */
export function normaliseStatus(status: string | null | undefined): ScreeningStatus {
  const value = (status ?? "").trim().toLowerCase();
  if (value === "approved") return "approved";
  if (value === "rejected") return "rejected";
  return "pending";
}

export function submissionRow(item: ScreeningSubmission): QueueRow {
  return {
    key: `sub-${item.id}`,
    source: "submission",
    id: item.id,
    status: normaliseStatus(item.status),
    createdAt: item.created_at ?? null,
    clientId: item.client_id ?? null,
    clientNpub: item.client_npub ?? null,
    // Presence, not truthiness: `{}` is a form the client submitted, `null`/absent is not.
    hasForm: item.form_data !== null && item.form_data !== undefined,
    formData: item.form_data ?? null,
    documentKeys: item.certificate_key ? [item.certificate_key] : [],
    signedDeclarationKey: item.signed_declaration_key ?? null,
    formDeletedAt: item.form_soft_deleted_at ?? null,
    formDownloadedAt: item.form_downloaded_at ?? null,
    reviewerNotes: item.reviewer_notes ?? null,
    withoutCertificate: !item.certificate_key,
    clientCountry: item.client_country ?? null,
    locationCheck: item.location_check ?? null,
    reason: item.reason ?? null,
    chatAllowed: item.chat_allowed ?? false,
  };
}

export function legacyRow(item: LegacyApproval): QueueRow {
  return {
    key: `appr-${item.id}`,
    source: "legacy_approval",
    id: item.id,
    status: normaliseStatus(item.status),
    createdAt: item.created_at ?? null,
    // No client_id exists on `approval`, so the applicant genuinely cannot be named here.
    clientId: null,
    clientNpub: null,
    hasForm: false,
    // `approval` predates the form entirely — it holds two loose documents and nothing else.
    formData: null,
    documentKeys: [item.document1, item.document2].filter(
      (key): key is string => typeof key === "string" && key.length > 0,
    ),
    signedDeclarationKey: null,
    formDeletedAt: null,
    formDownloadedAt: null,
    reviewerNotes: null,
    withoutCertificate: false,
    clientCountry: null,
    locationCheck: null,
    reason: null,
    chatAllowed: false,
  };
}

/** Newest first. Undated rows sort last rather than to the top, matching the notification bell. */
export function buildQueue(submissions: ScreeningSubmission[], approvals: LegacyApproval[]): QueueRow[] {
  const rows = [...submissions.map(submissionRow), ...approvals.map(legacyRow)];
  return rows.sort((a, b) => {
    const at = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return bt - at;
  });
}

/** What `pro_bono_upload` issues. Anything else is a URL or a path the client made up. */
const UPLOAD_KEY = /^pro-bono-uploads\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** Fallback only, used until `GET /screening/submissions/retention` answers: the real window
 * (and whether the sweep is even running) lives on the backend, `DEFAULT_FORM_RETENTION_SECS`
 * in `services/screening_retention.rs`, which is env-overridable per deployment. */
export const FORM_RETENTION_DAYS = 7;

/** When the form will be removed, or null if the row was never stamped. */
export function formRemovalDate(row: QueueRow, retentionDays: number = FORM_RETENTION_DAYS): Date | null {
  if (!row.formDeletedAt) return null;
  const at = new Date(row.formDeletedAt);
  if (Number.isNaN(at.getTime())) return null;
  return new Date(at.getTime() + retentionDays * 24 * 3600 * 1000);
}

/** The expiry chip and the page banner both turn urgent inside this window before the soonest
 * batch's removal — real elapsed time, not calendar days, so "the last 48 hours" means exactly
 * that regardless of where in the day it is read. */
export const URGENT_WINDOW_MS = 48 * 3600 * 1000;

/** "today" / "tomorrow" / "N days" — the wording the expiry chip and panel share, so the two
 * never disagree on how a count of days reads. */
export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft <= 0) return "today";
  if (daysLeft === 1) return "tomorrow";
  return `${daysLeft} days`;
}

/** Every uploaded file a reviewer may need to keep: the stored documents plus the signed
 * declaration. Shape-checked as well as server-tracked, since the document fetch follows URLs. */
export function savableFiles(row: QueueRow): { key: string; label: string }[] {
  const files = row.documentKeys.map((key, i) => ({
    key,
    label: row.documentKeys.length > 1 ? `document-${i + 1}` : "certificate",
  }));
  const signed = row.signedDeclarationKey;
  if (signed && UPLOAD_KEY.test(signed) && !signed.includes("..")) {
    files.push({ key: signed, label: "signed-declaration" });
  }
  return files;
}

/**
 * Approved applications whose form is still held, so the lawyer can still download it, and the
 * earliest removal date among them. Drives the lawyer-wide download reminder.
 */
export function formsAwaitingDownload(
  items: ScreeningSubmission[],
  retentionDays: number = FORM_RETENTION_DAYS,
): { ids: number[]; earliest: Date | null } {
  const rows = items
    .filter((item) => normaliseStatus(item.status) === "approved")
    .map(submissionRow)
    .filter((row) => row.hasForm && row.formDeletedAt);
  const dates = rows
    .map((row) => formRemovalDate(row, retentionDays))
    .filter((d): d is Date => d !== null);
  const earliest = dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null;
  return { ids: rows.map((row) => row.id), earliest };
}

/** One day's worth of approved forms due for removal. */
export interface ExpiryBatch {
  removalDate: Date;
  /** Approved forms removed on this date. */
  total: number;
  /** Of those, how many the lawyer has not yet downloaded. */
  left: number;
  /** Calendar days from `now` to `removalDate` — never a raw millisecond division, which drifts
   * a day near midnight and would disagree with the date shown beside it. */
  daysLeft: number;
}

/**
 * Approved, held forms grouped by the date they will be removed, for the top-bar countdown's
 * panel. Every batch is kept, even one the lawyer has fully saved (`left === 0`), so the panel
 * can show it as done rather than make it vanish; `soonest` skips those when picking what the
 * chip itself should read.
 */
export function expiryBatches(
  items: ScreeningSubmission[],
  now: Date,
  retentionDays: number = FORM_RETENTION_DAYS,
): {
  batches: ExpiryBatch[];
  totalLeft: number;
  totalForms: number;
  soonest: ExpiryBatch | null;
} {
  const rows = items
    .filter((item) => normaliseStatus(item.status) === "approved")
    .map(submissionRow)
    .filter((row) => row.hasForm && row.formDeletedAt);

  // Keyed by calendar day, not the exact instant: two forms decided minutes apart land on the
  // same removal day but never the same millisecond, and the panel means one row per day, not
  // one row per form.
  const byDate = new Map<number, { removalDate: Date; total: number; left: number }>();
  for (const row of rows) {
    const removalDate = formRemovalDate(row, retentionDays);
    if (!removalDate) continue;
    const day = startOfDay(removalDate);
    const key = day.getTime();
    const entry = byDate.get(key) ?? { removalDate: day, total: 0, left: 0 };
    entry.total += 1;
    if (!row.formDownloadedAt) entry.left += 1;
    byDate.set(key, entry);
  }

  const batches: ExpiryBatch[] = [...byDate.values()]
    .sort((a, b) => a.removalDate.getTime() - b.removalDate.getTime())
    .map((entry) => ({ ...entry, daysLeft: differenceInCalendarDays(entry.removalDate, now) }));

  return {
    batches,
    totalLeft: batches.reduce((sum, b) => sum + b.left, 0),
    totalForms: rows.length,
    soonest: batches.find((b) => b.left > 0) ?? null,
  };
}


/** What the lawyer reads on a request made without a certificate. It names the client's country
 *  rather than calling them "outside", and says why the certificate is missing and that the code is
 *  not part of the Philippine 60. A client whose phone was in the Philippines when asking may have
 *  chosen another country, so the lawyer is told, not blocked. */
export function abroadWording(row: QueueRow): { label: string; caption: string; warning: string | null } {
  const country = row.clientCountry ? countryWithFlag(row.clientCountry) : "Unknown";
  return {
    label: `Pro Bono request · ${country}`,
    caption: "No certificate is required there. Its code does not count toward your 60.",
    warning:
      row.locationCheck === "in_philippines"
        ? "Their phone was in the Philippines when they asked. You may ask them for a Certificate of Indigency."
        : null,
  };
}

/** The approve confirmation. Outside the Philippines the code is minted for the client and is not
 *  part of the Supreme Court's Philippine 60, which the lawyer should know before approving. */
export function approveConfirmMessage(row: QueueRow): string {
  const base = "This will mark the request as approved.";
  return row.withoutCertificate
    ? `${base} Approving gives this client a new Pro Bono code. It does not count toward your 60.`
    : base;
}

/** Approving takes one of the lawyer's free monthly codes, except for a client outside the
 *  Philippines, who gets a code of their own (`counts_toward_limit` in screening.rs). */
export function needsMonthlyCode(row: QueueRow): boolean {
  return row.source === "submission" && (row.clientCountry === null || row.clientCountry === "PH");
}
