// Sorts one client's bookings into the Clients tab's file panel, and labels each row of the
// client list.
//
// This runs when a lawyer opens the Clients tab or picks a client. It goes wrong as: a request to
// verify missing from the client's file or listed under Sessions instead, "All 2 dates have
// already passed." shown while a date is still ahead (or a red "Date passed" tag on a future
// one), a session listed as Done that has not ended, or a client shown by a long key that runs
// off the row.

/**
 * Helpers for the Clients tab, which is built on matters.
 *
 * The list itself -- which clients, in what order, how many per filter -- comes from
 * `GET /api/matters` one page at a time, ordered and counted in SQL, so none of that is worked
 * out here. What is left is turning one matter's bookings (`?matter_id=`) into the file's
 * sections, and the short labels on each row.
 *
 * Pure, so the rules can be asserted rather than eyeballed.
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

export type MatterFilter = "all" | "verify" | "booked";

/** One page of `GET /api/matters?limit=&offset=&filter=`. */
export interface MatterPage {
  items: Matter[];
  /** Matters matching the active filter, across every page. */
  total: number;
  counts: Record<MatterFilter, number>;
  /** Bookings waiting on the lawyer across all their matters. */
  awaiting: number;
}

/** A booking as `GET /db_api/lawyer_bookings` returns it. */
export interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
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

const ms = (iso: string) => Date.parse(iso);

/**
 * One client's bookings, split the way the file panel shows them.
 *
 * `pending` is every booking the lawyer has not confirmed, whatever its date -- a request whose
 * date has passed still needs an answer. A confirmed session still in progress counts as ahead.
 */
export function splitMatterBookings(bookings: LawyerBooking[], now: number) {
  const booked = bookings.filter((b) => b.status === "booked");
  const pending = booked
    .filter((b) => b.attorney_confirmed === false)
    .sort((a, b) => ms(a.start_time) - ms(b.start_time));
  const confirmed = booked.filter((b) => b.attorney_confirmed !== false);
  const upcoming = confirmed
    .filter((b) => !(ms(b.end_time) <= now))
    .sort((a, b) => ms(a.start_time) - ms(b.start_time));
  const past = confirmed
    .filter((b) => ms(b.end_time) <= now)
    .sort((a, b) => ms(b.start_time) - ms(a.start_time));
  return { pending, upcoming, past };
}

/** An unparseable time counts as not passed: a wrong red tag is worse than a missing one. */
export function datePassed(b: LawyerBooking, now: number): boolean {
  return ms(b.start_time) <= now;
}

export function allDatesPassed(pending: LawyerBooking[], now: number): boolean {
  return pending.length > 0 && pending.every((b) => datePassed(b, now));
}

/** `npub1m7l…jtvlf`: enough to tell clients apart without running off the row. */
export function shortNpub(npub: string): string {
  return npub.length > 16 ? `${npub.slice(0, 8)}…${npub.slice(-5)}` : npub;
}

export function matterSubline(m: Matter, fmt: (iso: string) => string): string {
  if (m.next_consultation) return `Next: ${fmt(m.next_consultation)}`;
  if (m.last_consultation) return `Last: ${fmt(m.last_consultation)}`;
  return "No sessions yet";
}
