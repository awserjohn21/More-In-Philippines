// Works out which clients a lawyer can message from Chat's "My clients" list: anyone with a
// booking the lawyer verified, past or upcoming, soonest session first. This runs when the
// lawyer opens Chat. When it goes wrong they report a client missing from My clients after
// verifying their booking, or a client listed whose booking they never verified.
import type { LawyerBooking } from "../Clients/clientRoster";

export interface BookedClient {
  npub: string;
  /** Start of the soonest session not yet over; a session in progress counts. */
  nextSession: string | null;
  /** End of the most recent session already over. */
  lastSession: string | null;
  confirmedSessions: number;
  /** For "Open client file": the matter of the latest booking that has one. */
  matterId: number | null;
}

const ms = (iso: string) => Date.parse(iso);

export function bookedClients(bookings: LawyerBooking[], now: number): BookedClient[] {
  if (!Array.isArray(bookings)) return [];
  const byNpub = new Map<string, BookedClient>();
  const matterStart = new Map<string, number>();

  // A booking still awaiting Verify is left out: the lawyer hasn't accepted that client yet.
  for (const b of bookings) {
    if (b.status !== "booked" || b.attorney_confirmed !== true || !b.client_npub) continue;
    const c = byNpub.get(b.client_npub) ?? {
      npub: b.client_npub,
      nextSession: null,
      lastSession: null,
      confirmedSessions: 0,
      matterId: null,
    };
    c.confirmedSessions += 1;
    if (ms(b.end_time) > now) {
      if (!c.nextSession || ms(b.start_time) < ms(c.nextSession)) c.nextSession = b.start_time;
    } else if (!c.lastSession || ms(b.end_time) > ms(c.lastSession)) {
      c.lastSession = b.end_time;
    }
    if (b.matter_id != null && ms(b.start_time) > (matterStart.get(b.client_npub) ?? -Infinity)) {
      c.matterId = b.matter_id;
      matterStart.set(b.client_npub, ms(b.start_time));
    }
    byNpub.set(b.client_npub, c);
  }

  return [...byNpub.values()].sort((a, b) => {
    if (a.nextSession && b.nextSession) return ms(a.nextSession) - ms(b.nextSession);
    if (a.nextSession || b.nextSession) return a.nextSession ? -1 : 1;
    return ms(b.lastSession ?? "") - ms(a.lastSession ?? "");
  });
}
