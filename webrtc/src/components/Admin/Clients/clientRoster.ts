/**
 * Turns the lawyer's raw booking list into one row per client.
 *
 * `/db_api/lawyer_bookings` already returns status, `attorney_confirmed`, payment tier and
 * both timestamps. The Clients page fetched all of it and kept only the npub, then carried a
 * comment saying consult counts "have no backing data source yet" — they were in the response
 * the whole time. Everything below is derived, with no new endpoint.
 *
 * Pure so the date and status arithmetic can be asserted rather than eyeballed.
 */
export interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  attorney_confirmed?: boolean;
  /** Client-submitted payment screenshot, for the manual-verification tier. */
  payment_proof_key?: string | null;
  payment_tier?: string | null;
  reason?: string | null;
}

export interface ClientSummary {
  clientId: number;
  npub: string;
  /** Bookings that represent real consultations — cancelled and declined excluded. */
  consultations: number;
  /** Earliest booking of any kind, as an ISO string. */
  since: string | null;
  /** Most recent consultation already finished. */
  lastConsultation: string | null;
  /** Soonest consultation still ahead. */
  nextConsultation: string | null;
  /**
   * Bookings this client is waiting on the lawyer for: taken, but not yet confirmed.
   *
   * The backend has had `confirm_booking` / `decline_booking` behind a lawyer guard for some
   * time and **nothing in the frontend calls either**, so this count is currently the only
   * place a lawyer can even see that someone is waiting.
   */
  awaitingConfirmation: number;
  /** The actual rows behind `awaitingConfirmation`, soonest first, so they can be acted on. */
  pending: LawyerBooking[];
}

const COUNTED = new Set(["booked", "completed"]);

export function summariseClients(
  bookings: LawyerBooking[],
  now: Date = new Date(),
): ClientSummary[] {
  const byClient = new Map<number, { npub: string; rows: LawyerBooking[] }>();

  for (const b of bookings) {
    if (b.client_id == null || !b.client_npub) continue;
    const entry = byClient.get(b.client_id);
    if (entry) entry.rows.push(b);
    else byClient.set(b.client_id, { npub: b.client_npub, rows: [b] });
  }

  const nowMs = now.getTime();

  return Array.from(byClient.entries()).map(([clientId, { npub, rows }]) => {
    const counted = rows.filter((r) => COUNTED.has(r.status));
    // Unparseable timestamps are dropped rather than becoming NaN and poisoning the min/max.
    const times = (list: LawyerBooking[], field: "start_time" | "end_time") =>
      list.map((r) => Date.parse(r[field])).filter((t) => Number.isFinite(t));

    const pending = rows
      .filter((r) => r.status === "booked" && r.attorney_confirmed === false)
      .sort((x, y) => Date.parse(x.start_time) - Date.parse(y.start_time));

    const starts = times(rows, "start_time");
    const past = times(counted, "end_time").filter((t) => t <= nowMs);
    const future = times(counted, "start_time").filter((t) => t > nowMs);

    return {
      clientId,
      npub,
      consultations: counted.length,
      since: starts.length ? new Date(Math.min(...starts)).toISOString() : null,
      lastConsultation: past.length ? new Date(Math.max(...past)).toISOString() : null,
      nextConsultation: future.length ? new Date(Math.min(...future)).toISOString() : null,
      awaitingConfirmation: pending.length,
      pending,
    };
  });
}

/** Most-recently-active first, so the list leads with whoever the lawyer is dealing with. */
export function byRecentActivity(a: ClientSummary, b: ClientSummary): number {
  const key = (c: ClientSummary) =>
    Math.max(
      c.nextConsultation ? Date.parse(c.nextConsultation) : 0,
      c.lastConsultation ? Date.parse(c.lastConsultation) : 0,
    );
  // Anyone waiting on the lawyer outranks pure recency — that is the actionable row.
  if (a.awaitingConfirmation !== b.awaitingConfirmation) {
    return b.awaitingConfirmation - a.awaitingConfirmation;
  }
  return key(b) - key(a);
}
