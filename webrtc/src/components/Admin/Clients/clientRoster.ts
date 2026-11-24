// Sorts one client's bookings into the Clients tab's file panel, and labels each row of the
// client list.
//
// This runs when a lawyer opens the Clients tab or picks a client. It goes wrong as: a booking
// missing from the client's sessions, a session listed as Completed that has not ended, or a
// client shown by a long key that runs off the row.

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
  /** Payment screenshot on older bookings; new bookings never carry one. */
  payment_proof_key?: string | null;
  payment_tier?: string | null;
  reason?: string | null;
}

const ms = (iso: string) => Date.parse(iso);

/**
 * One client's bookings, split the way the file panel shows them. A paid booking is final, so an
 * unconfirmed one (only on-chain payments still waiting on the network) is a session like any
 * other. A session still in progress counts as ahead.
 */
export function splitMatterBookings(bookings: LawyerBooking[], now: number) {
  const booked = bookings.filter((b) => b.status === "booked");
  const upcoming = booked
    .filter((b) => !(ms(b.end_time) <= now))
    .sort((a, b) => ms(a.start_time) - ms(b.start_time));
  const past = booked
    .filter((b) => ms(b.end_time) <= now)
    .sort((a, b) => ms(b.start_time) - ms(a.start_time));
  return { upcoming, past };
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
