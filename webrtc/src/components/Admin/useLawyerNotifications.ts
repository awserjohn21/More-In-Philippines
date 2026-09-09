import { useCallback, useEffect, useState } from "react";
import api from "../Utils/apiClient";

/**
 * The lawyer's actionable inbox: things waiting on a decision from them.
 *
 * No new backend was needed — every source already existed. Pulling them into one shape stops
 * the bell, the badges and the Requests rail disagreeing about what is outstanding.
 *
 * Approvals and screening submissions are both `pro_bono` because they share one review queue
 * (/lawyer/screening), so the badge counts them together.
 *
 * Deliberately narrow: an item appears here ONLY if the lawyer has to accept or decline it.
 * A confirmed booking or a settled approval is not a notification, it is history.
 */

export type LawyerNotificationKind = "booking" | "pro_bono" | "referral";

export interface LawyerNotification {
  id: string;
  kind: LawyerNotificationKind;
  title: string;
  detail: string;
  /** Sort key, and what the UI renders as "when". */
  at: Date | null;
  /** Where acting on it happens. */
  href: string;
}

interface LawyerBookingRow {
  id: number;
  start_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
}

interface ApprovalRow {
  id: number;
  status: string;
  created_at: string | null;
}

interface ReferralRow {
  id: number;
  created_at: string | null;
}

interface ScreeningRow {
  id: number;
  status: string;
  created_at: string | null;
  /** Both read only by the client hook below. `pro_bono_code` is reserved at approval. */
  updated_at?: string | null;
  lawyer_id?: number;
  pro_bono_code?: string | null;
}

const asDate = (v: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

/** How often the bar re-checks. Matches the existing approvals poll it replaces. */
const POLL_MS = 60_000;

export function useLawyerNotifications() {
  const [items, setItems] = useState<LawyerNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    // Settled, not all-or-nothing: one endpoint failing must not blank the other's items.
    const [bookingsResult, approvalsResult, screeningResult, referralsResult] = await Promise.allSettled([
      api.get<LawyerBookingRow[]>("/db_api/lawyer_bookings"),
      api.get("/db_api/approvals"),
      api.get<ScreeningRow[]>("/screening/submissions", { params: { role: "lawyer" } }),
      // Only referrals *to* me: one I sent is waiting on somebody else, so by this hook's own
      // rule it is not my notification.
      api.get<ReferralRow[]>("/api/referrals", { params: { role: "received", status: "pending" } }),
    ]);

    const next: LawyerNotification[] = [];

    if (bookingsResult.status === "fulfilled") {
      const rows = Array.isArray(bookingsResult.value.data) ? bookingsResult.value.data : [];
      for (const b of rows) {
        // `attorney_confirmed` is set from the payment tier at booking time, and reset to
        // false whenever a client reschedules — so this is the same flag the Requests rail
        // uses, and a moved booking correctly reappears as something to decide on.
        if (b.status !== "booked" || b.attorney_confirmed) continue;
        const start = asDate(b.start_time);
        next.push({
          id: `booking-${b.id}`,
          kind: "booking",
          title: "New booking request",
          detail: start
            ? `Consultation on ${start.toLocaleString(undefined, {
                month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
              })}${b.reason ? ` — ${b.reason}` : ""}`
            : b.reason ?? "Awaiting your decision",
          at: start,
          href: "/admin/bookings",
        });
      }
    }

    if (approvalsResult.status === "fulfilled") {
      const raw = approvalsResult.value.data;
      const rows: ApprovalRow[] = Array.isArray(raw) ? raw : raw?.approvals ?? [];
      for (const a of rows) {
        if (a.status === "approved" || a.status === "rejected") continue;
        next.push({
          id: `approval-${a.id}`,
          kind: "pro_bono",
          title: "Pro bono request",
          detail: "A client has submitted documents for your review.",
          at: asDate(a.created_at),
          href: "/lawyer/screening",
        });
      }
    }

    // Certificate-of-indigency submissions share the eligibility queue with the approvals
    // above, so they count toward the same badge.
    if (screeningResult.status === "fulfilled") {
      const rows = Array.isArray(screeningResult.value.data) ? screeningResult.value.data : [];
      for (const s of rows) {
        if (s.status !== "pending") continue;
        next.push({
          id: `screening-${s.id}`,
          kind: "pro_bono",
          title: "Certificate of indigency",
          detail: "A client has submitted a certificate for your review.",
          at: asDate(s.created_at),
          href: "/lawyer/screening",
        });
      }
    }

    if (referralsResult.status === "fulfilled") {
      const rows = Array.isArray(referralsResult.value.data) ? referralsResult.value.data : [];
      for (const r of rows) {
        next.push({
          id: `referral-${r.id}`,
          kind: "referral",
          title: "Matter referred to you",
          detail: "A colleague wants to hand a matter over — accept or decline in Counsel.",
          at: asDate(r.created_at),
          href: "/admin/counsel",
        });
      }
    }

    // Newest first; anything undated sorts last rather than to the top.
    next.sort((x, y) => (y.at?.getTime() ?? 0) - (x.at?.getTime() ?? 0));
    setItems(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    let alive = true;
    const run = () => { if (alive) void load(); };
    run();
    const timer = window.setInterval(run, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [load]);

  return {
    items,
    loading,
    total: items.length,
    bookings: items.filter((i) => i.kind === "booking").length,
    proBono: items.filter((i) => i.kind === "pro_bono").length,
    referrals: items.filter((i) => i.kind === "referral").length,
    refresh: load,
  };
}

// ─── Client side ─────────────────────────────────────────────────────────────
//
// The client's bell, sharing this file rather than getting its own so the item shape, the
// poll cadence and the "only if it is still actionable" rule stay defined once. It lives
// under Admin/ only because this file predates it.
//
// For whoever merges `main`: `main` already has a `notifications` table (migration 053) whose
// first notif_type is `probono_approved`, plus api/notifications.rs. This polls because that
// table is not on this branch yet — when it lands, this should read it instead, which is what
// 053's own header anticipates.

/** Carries the reserved code, so the booking page can apply it without the client typing it. */
export interface ClientNotification extends LawyerNotification {
  proBonoCode?: string;
}

export function useClientNotifications() {
  const [items, setItems] = useState<ClientNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<ScreeningRow[]>("/screening/submissions", {
        params: { role: "client" },
      });
      const rows = Array.isArray(data) ? data : [];
      const next: ClientNotification[] = [];

      for (const s of rows) {
        // Approved *and* carrying a code. An approval with no code reserved is not actionable —
        // there is nothing to spend — so it must not become a notification that navigates to a
        // booking the client cannot complete.
        if (s.status !== "approved" || !s.pro_bono_code || s.lawyer_id == null) continue;

        next.push({
          id: `probono-${s.id}`,
          kind: "pro_bono",
          title: "Pro bono approved",
          detail: "Pick a date and time — your code is applied for you.",
          at: asDate(s.updated_at ?? s.created_at),
          href: `/book/${s.lawyer_id}`,
          proBonoCode: s.pro_bono_code,
        });
      }

      next.sort((x, y) => (y.at?.getTime() ?? 0) - (x.at?.getTime() ?? 0));
      setItems(next);
    } catch (err) {
      // A failed poll leaves the previous items alone rather than blanking the bell — the same
      // posture as the lawyer hook's allSettled above.
      console.warn("[useClientNotifications] could not load notifications", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const run = () => { if (alive) void load(); };
    run();
    const timer = window.setInterval(run, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [load]);

  return { items, loading, total: items.length, refresh: load };
}
