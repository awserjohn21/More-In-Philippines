// Picks which booking a client's chat thread shows in its banner: the one they asked to
// reschedule, else their soonest verified session still ahead. This runs when the lawyer opens
// a client's thread or Chat's list. When it goes wrong they report no booking banner in a
// client's chat, the wrong session shown, or no "Reschedule" mark on a client who asked to move.
import type { LawyerBooking } from "../Clients/clientRoster";
import type { RescheduleRequest } from "../dashboardRequests";

export interface BannerBooking {
  bookingId: number;
  start: string;
  end: string;
  request: RescheduleRequest | null;
}

const ms = (iso: string) => Date.parse(iso);

// Same rule as bookedClients: a booking still awaiting Verify is not this lawyer's client yet.
const isConfirmed = (b: LawyerBooking) => b.status === "booked" && b.attorney_confirmed === true;

// A request carries the booking's slot id but its own client_npub can be empty, so the client is
// found through their booking.
function requestsOf(bookings: LawyerBooking[], requests: RescheduleRequest[], clientNpub: string) {
  const mine = new Set(bookings.filter((b) => b.client_npub === clientNpub).map((b) => b.id));
  return requests.filter((r) => mine.has(r.slot_id));
}

export function bannerBooking(
  bookings: LawyerBooking[], requests: RescheduleRequest[], clientNpub: string, now: number,
): BannerBooking | null {
  if (!Array.isArray(bookings)) return null;
  const reqs = Array.isArray(requests) ? requestsOf(bookings, requests, clientNpub) : [];

  // A pending request wins over a sooner session: it is the one needing the lawyer's answer.
  const asked = reqs.sort((a, b) => ms(a.current_start_time) - ms(b.current_start_time))[0];
  if (asked) {
    return { bookingId: asked.slot_id, start: asked.current_start_time, end: asked.current_end_time, request: asked };
  }

  const next = bookings
    .filter((b) => b.client_npub === clientNpub && isConfirmed(b) && ms(b.end_time) > now)
    .sort((a, b) => ms(a.start_time) - ms(b.start_time))[0];
  return next ? { bookingId: next.id, start: next.start_time, end: next.end_time, request: null } : null;
}

export function npubsWithRequest(bookings: LawyerBooking[], requests: RescheduleRequest[]): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(bookings) || !Array.isArray(requests)) return out;
  const slots = new Set(requests.map((r) => r.slot_id));
  for (const b of bookings) if (b.client_npub && slots.has(b.id)) out.add(b.client_npub);
  return out;
}

// "1:00 PM – 1:50 PM" reads as clutter in a one-line banner; "1:00 – 1:50 PM" says the same. A range
// across noon, or a format this does not recognise (a 24-hour locale), is left as given.
export function compactTimeRange(range: string): string {
  const m = /^(\d{1,2}:\d{2}) (AM|PM) – (\d{1,2}:\d{2}) (AM|PM)$/.exec(range);
  return m && m[2] === m[4] ? `${m[1]} – ${m[3]} ${m[4]}` : range;
}

export const timeStart = (range: string): string => range.split(" – ")[0];
