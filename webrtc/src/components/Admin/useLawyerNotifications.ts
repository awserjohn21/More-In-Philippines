// The lawyer's bell: bookings, pro bono requests, screenings and referrals waiting on them, plus
// unread alerts. It updates the moment one arrives or is settled. This runs when the lawyer opens
// any page with the top bar; they would report a badge that never clears or a new request missing.

import { useCallback, useEffect, useState } from "react";
import api from "../Utils/apiClient";
import { fetchNotifications, markNotificationRead, type NotificationItem } from "../Utils/notificationsApi";
import { useActivityRevision, useBookingRevision } from "../Utils/realtime/useLiveRevision";
import { reminderWhen } from "../Client/notificationPresentation";

/**
 * The lawyer's actionable inbox: things waiting on a decision from them.
 *
 * No new backend was needed — every source already existed. Pulling them into one shape stops
 * the bell, the badges and the Requests rail disagreeing about what is outstanding.
 *
 * Approvals and screening submissions are both `pro_bono` because they share one review queue
 * (/lawyer/screening), so the badge counts them together.
 *
 * Deliberately narrow: an item appears here ONLY if the lawyer has to accept or decline it,
 * or at minimum be told about it. A confirmed booking or a settled approval is not a
 * notification, it is history — which is also why the `reschedule`/`cancellation`/`refund`
 * items below are sourced only from the caller's *unread* rows in the real notifications
 * table (`/api/notifications`): they stay until the lawyer dismisses them (`dismiss`,
 * `dismissAll`), never as a side effect of opening one. The other sources leave once handled,
 * which they get for free from their own queries.
 */

export type LawyerNotificationKind = "booking" | "pro_bono" | "referral" | "reschedule" | "cancellation" | "refund" | "reminder" | "payment" | "room";

function reminderDetail(startTime: string | undefined): string {
  const start = startTime ? new Date(startTime) : null;
  if (!start || Number.isNaN(start.getTime())) return "A booked consultation is about to begin.";
  const when = reminderWhen(start);
  return `Starts ${when}. Open your room from the dashboard.`;
}

/** Notification-table types surfaced in this bell — see notificationsApi.ts's NOTIFICATION_TYPES
 *  for the full wire contract. The two `reschedule_*` outcome types are excluded because they're
 *  sent to the client, not the lawyer. `booking_created` IS included, but only conditionally: a
 *  booking still awaiting the lawyer's decision is already shown as a `booking` item sourced from
 *  `/db_api/lawyer_bookings` above, so that case is skipped below to avoid a duplicate. An
 *  auto-confirmed (already paid) booking never appears in that list — `attorney_confirmed` is
 *  `true` from the moment it's inserted — so for those, this is the only thing that tells the
 *  lawyer anything landed on their calendar at all. */
const RELEVANT_NOTIF_TYPES = new Set([
  "booking_reminder",
  "booking_reminder_soon",
  "reschedule_requested",
  "booking_cancelled",
  "refund_pending",
  "refund_requested",
  "refund_confirmed",
  "booking_created",
  "referral_accepted",
  "referral_declined",
  "payment_received",
  "room_knock",
]);

export interface LawyerNotification {
  id: string;
  kind: LawyerNotificationKind;
  title: string;
  detail: string;
  /** Sort key, and what the UI renders as "when". */
  at: Date | null;
  /** Where acting on it happens. */
  href: string;
  /** Set only for `reschedule`/`cancellation`/`refund` items — the real notifications-table
   *  row id, needed to mark it read (see `dismiss`) when the lawyer dismisses it. */
  sourceNotificationId?: number;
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
}

const asDate = (v: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

export function useLawyerNotifications() {
  const [items, setItems] = useState<LawyerNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    // Settled, not all-or-nothing: one endpoint failing must not blank the other's items.
    // Each source is asked server-side for only what the bell can show: this runs on every
    // change on every lawyer page, and whole histories were being downloaded to be discarded here.
    // The per-source checks below stay as a second guard.
    const [bookingsResult, approvalsResult, screeningResult, referralsResult, notificationsResult] =
      await Promise.allSettled([
        api.get<LawyerBookingRow[]>("/db_api/lawyer_bookings", { params: { pending: true } }),
        api.get("/db_api/approvals", { params: { pending: true } }),
        api.get<ScreeningRow[]>("/screening/submissions", { params: { role: "lawyer", status: "pending" } }),
        // Only referrals *to* me: one I sent is waiting on somebody else, so by this hook's own
        // rule it is not my notification.
        api.get<ReferralRow[]>("/api/referrals", { params: { role: "received", status: "pending" } }),
        fetchNotifications(50, 0, { unread: true }),
      ]);

    const next: LawyerNotification[] = [];
    // Booking ids already represented by a pending "New booking request" item below —
    // a `booking_created` row for one of these would be a duplicate, so it's skipped.
    const pendingBookingIds = new Set<number>();

    if (bookingsResult.status === "fulfilled") {
      const rows = Array.isArray(bookingsResult.value.data) ? bookingsResult.value.data : [];
      for (const b of rows) {
        // `attorney_confirmed` is set from the payment tier at booking time, and reset to
        // false whenever a client reschedules — so this is the same flag the Requests rail
        // uses, and a moved booking correctly reappears as something to decide on.
        if (b.status !== "booked" || b.attorney_confirmed) continue;
        pendingBookingIds.add(b.id);
        const start = asDate(b.start_time);
        next.push({
          id: `booking-${b.id}`,
          kind: "booking",
          // Only bookings the server could not verify are still unconfirmed.
          title: "Booking needs verification",
          detail: start
            ? `Consultation on ${start.toLocaleString(undefined, {
                month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
              })}${b.reason ? ` — ${b.reason}` : ""}`
            : b.reason ?? "Awaiting your decision",
          at: start,
          // The /admin/bookings list page no longer exists; its route renders nothing.
          href: `/admin/bookings/${b.id}`,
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

    if (notificationsResult.status === "fulfilled") {
      const rows: NotificationItem[] = Array.isArray(notificationsResult.value)
        ? notificationsResult.value
        : [];
      for (const n of rows) {
        // Unread only, and only the types this bell decides about — see
        // RELEVANT_NOTIF_TYPES above. A booking_created row for a booking that's still
        // awaiting the lawyer's decision is already shown as a pending "booking" item.
        if (n.read_at || !RELEVANT_NOTIF_TYPES.has(n.notif_type)) continue;
        if (n.notif_type === "booking_created" && n.reference_id != null && pendingBookingIds.has(n.reference_id)) {
          continue;
        }
        const parsedBody = (() => {
          try {
            return n.body ? (JSON.parse(n.body) as { client_npub?: string; amount_sats?: number; client_name?: string; start_time?: string }) : {};
          } catch { return {}; }
        })();
        const clientNpub = parsedBody.client_npub;
        const [kind, title, detail, href]: [LawyerNotificationKind, string, string, string] =
          n.notif_type === "booking_reminder" || n.notif_type === "booking_reminder_soon"
            ? [
                "reminder",
                n.title,
                reminderDetail(parsedBody.start_time),
                n.reference_id != null ? `/admin/bookings/${n.reference_id}` : "/admin/dashboard",
              ]
            : n.notif_type === "reschedule_requested"
            ? [
                "reschedule",
                "Reschedule requested",
                "A client requested a new time for their booking.",
                n.reference_id != null ? `/admin/bookings/${n.reference_id}` : "/admin/dashboard",
              ]
            : n.notif_type === "booking_cancelled"
              // `/admin` is the login redirect, not the lawyer's home.
              ? ["cancellation", "Booking cancelled", "A client cancelled their booking.", "/admin/dashboard"]
              : n.notif_type === "booking_created"
                ? ["booking", "New booking confirmed", "A client booked and paid — no action needed.", "/admin/dashboard"]
                : n.notif_type === "referral_accepted"
                  ? ["referral", "Referral accepted", "A colleague took over the matter you referred. Settle any fee with them in chat.", "/admin/counsel"]
                  : n.notif_type === "referral_declined"
                    ? ["referral", "Referral declined", "A colleague declined the matter you referred. It is still yours.", "/admin/counsel"]
                    : n.notif_type === "room_knock"
                      // The room id is the lawyer's own, so the dashboard's Join room is the way in.
                      ? [
                          "room",
                          "A client is waiting in your room",
                          `${parsedBody.client_name ?? "A client"} is waiting in your room.`,
                          "/admin/dashboard",
                        ]
                    : n.notif_type === "refund_requested"
                      // The client's thread, as for refund_pending: the Refund button there opens
                      // the dialog with where they asked for it to go.
                      ? [
                          "refund",
                          "Refund requested",
                          parsedBody.amount_sats != null
                            ? `A client said where to send their refund of ${parsedBody.amount_sats.toLocaleString("en-US")} sats.`
                            : "A client said where to send their refund.",
                          clientNpub ? `/admin/messages?peer=${encodeURIComponent(clientNpub)}` : "/admin/messages",
                        ]
                    : n.notif_type === "refund_confirmed"
                      ? [
                          "refund",
                          "Refund confirmed",
                          parsedBody.amount_sats != null
                            ? `A client received their refund of ${parsedBody.amount_sats.toLocaleString("en-US")} sats. Nothing more to do.`
                            : "A client received their refund. Nothing more to do.",
                          clientNpub ? `/admin/messages?peer=${encodeURIComponent(clientNpub)}` : "/admin/messages",
                        ]
                    : n.notif_type === "payment_received"
                      ? [
                          "payment",
                          "Payment received",
                          parsedBody.amount_sats != null
                            ? `A client paid ${parsedBody.amount_sats.toLocaleString()} sats on-chain.`
                            : "A client's on-chain payment arrived.",
                          "/admin/gain",
                        ]
                      : [
                    "refund",
                    "Refund pending",
                    "A refund is owed for a cancelled booking.",
                    clientNpub ? `/admin/messages?peer=${encodeURIComponent(clientNpub)}` : "/admin/messages",
                  ];
        next.push({
          id: `notification-${n.id}`,
          kind,
          title,
          detail,
          at: asDate(n.created_at),
          href,
          sourceNotificationId: n.id,
        });
      }
    }

    // Newest first; anything undated sorts last rather than to the top.
    next.sort((x, y) => (y.at?.getTime() ?? 0) - (x.at?.getTime() ?? 0));
    setItems(next);
    setLoading(false);
  }, []);

  /** Marks the given items' notifications-table rows read; items sourced elsewhere have nothing
   *  to mark, so they are left alone. The row leaves the list at once and the reload then
   *  settles it: a mark that failed brings the row back instead of hiding it for good. */
  const retire = useCallback(async (targets: LawyerNotification[]) => {
    const dismissable = targets.filter((t) => t.sourceNotificationId != null);
    if (dismissable.length === 0) return;
    const gone = new Set(dismissable.map((t) => t.id));
    setItems((prev) => prev.filter((i) => !gone.has(i.id)));
    const results = await Promise.allSettled(dismissable.map((t) => markNotificationRead(t.sourceNotificationId as number)));
    for (const r of results) {
      if (r.status === "rejected") console.warn("Could not mark notification read", r.reason);
    }
    await load();
  }, [load]);

  const dismiss = useCallback((item: LawyerNotification) => retire([item]), [retire]);

  // Only the rows on screen: one that arrived while the menu was open has not been seen yet.
  const dismissAll = useCallback(() => retire(items), [retire, items]);

  // Bookings count too: a booking waiting on the lawyer is a bell item but announces as a booking.
  const activityRevision = useActivityRevision();
  const bookingRevision = useBookingRevision();
  useEffect(() => {
    void load();
  }, [load, activityRevision, bookingRevision]);

  return {
    items,
    loading,
    total: items.length,
    bookings: items.filter((i) => i.kind === "booking").length,
    proBono: items.filter((i) => i.kind === "pro_bono").length,
    referrals: items.filter((i) => i.kind === "referral").length,
    refresh: load,
    dismiss,
    dismissAll,
  };
}
