// Orders the Clients tab's matters and attaches each waiting booking to its matter, so the card
// shows the right client's request.
//
// This runs when the Clients tab builds its list. It goes wrong as: a waiting request showing under
// the wrong client or not at all, a booking older than matters that has no card to sit on, or
// matters listed in the wrong order (most recent activity should come first).

/**
 * Helpers for the Clients tab, which is built on matters.
 *
 * This file used to turn the lawyer's whole booking list into one row per client -- grouping by
 * `client_id` and working out consultation counts and first/last/next dates in the browser --
 * because there was no case entity to ask. There is now: `GET /api/matters` returns one row per
 * matter with those numbers already computed in SQL (`Matter` below), so nothing is inferred
 * here. What is left is deliberately small: attaching a booking that is waiting on the lawyer to
 * its matter by key, and ordering.
 *
 * Pure, so the ordering rules can be asserted rather than eyeballed.
 */

/** A matter as `GET /api/matters` returns it. */
export interface Matter {
  id: number;
  client_id: number;
  client_npub: string | null;
  title: string;
  status: "open" | "closed";
  created_at: string;
  /** Booked consultations on this matter with the current lawyer. */
  consultations: number;
  /** End of the most recent consultation already finished. */
  last_consultation: string | null;
  /** Start of the soonest consultation still ahead. */
  next_consultation: string | null;
  /** Booked consultations the lawyer has not confirmed yet. */
  awaiting_confirmation: number;
}

/** A booking as `GET /db_api/lawyer_bookings` returns it. */
export interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  /** The matter the booking belongs to; null only for a booking older than matters. */
  matter_id?: number | null;
  start_time: string;
  end_time: string;
  status: string;
  attorney_confirmed?: boolean;
  /** Client-submitted payment screenshot, for the manual-verification tier. */
  payment_proof_key?: string | null;
  payment_tier?: string | null;
  reason?: string | null;
}

/**
 * The bookings waiting on the lawyer, grouped by the matter they belong to, soonest first.
 *
 * These are the rows the lawyer can act on (confirm or decline). A booking is keyed to its matter
 * by `matter_id`, a real foreign key -- not matched up by comparing client ids -- so a client with
 * two matters with this lawyer cannot have a request land on the wrong one.
 */
export function pendingByMatter(bookings: LawyerBooking[]): Map<number, LawyerBooking[]> {
  const byMatter = new Map<number, LawyerBooking[]>();
  for (const b of bookings) {
    if (b.matter_id == null) continue;
    if (b.status !== "booked" || b.attorney_confirmed !== false) continue;
    const list = byMatter.get(b.matter_id);
    if (list) list.push(b);
    else byMatter.set(b.matter_id, [b]);
  }
  for (const list of byMatter.values()) {
    list.sort((x, y) => Date.parse(x.start_time) - Date.parse(y.start_time));
  }
  return byMatter;
}

/** Most-recently-active first, so the list leads with whoever the lawyer is dealing with. */
export function byRecentActivity(a: Matter, b: Matter): number {
  // Unparseable timestamps count as "never" rather than becoming NaN and poisoning the sort.
  const ms = (iso: string | null) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? t : 0;
  };
  const key = (m: Matter) => Math.max(ms(m.next_consultation), ms(m.last_consultation));
  // Anyone waiting on the lawyer outranks pure recency — that is the actionable row.
  if (a.awaiting_confirmation !== b.awaiting_confirmation) {
    return b.awaiting_confirmation - a.awaiting_confirmation;
  }
  return key(b) - key(a);
}
