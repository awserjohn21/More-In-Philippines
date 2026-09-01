import { useCallback, useEffect, useState } from "react";
import api from "../Utils/apiClient";

/**
 * The lawyer's actionable inbox: things waiting on a decision from them.
 *
 * No new backend was needed — both sources already existed and were already being fetched
 * separately by the top bar (approvals, for its badge) and the Requests rail (bookings). This
 * pulls them into one shape so the bell, the badges and the rail cannot disagree about how
 * many things are outstanding.
 *
 * Deliberately narrow: an item appears here ONLY if the lawyer has to accept or decline it.
 * A confirmed booking or a settled approval is not a notification, it is history.
 */

export type LawyerNotificationKind = "booking" | "pro_bono";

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
    const [bookingsResult, approvalsResult] = await Promise.allSettled([
      api.get<LawyerBookingRow[]>("/db_api/lawyer_bookings"),
      api.get("/db_api/approvals"),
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
          href: "/admin/approvals",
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
    refresh: load,
  };
}
