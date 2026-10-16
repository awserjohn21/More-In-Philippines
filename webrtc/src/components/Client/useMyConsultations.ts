// Loads the client's booked consultations and works out each one's status and the lawyer's name
// for My Consultations and the Dashboard, refreshing every 30 seconds.
//
// This runs when a client opens the Dashboard or My Consultations. It goes wrong as: the message
// "Could not load your consultations. Please refresh to try again.", a lawyer shown by a short key
// instead of a name (no profile found on the relays), a consultation stuck as Upcoming when it
// should be Ready to join (the ready window opens five minutes before the start), or a changed
// time or refund request not showing.

import { useEffect, useState } from 'react';
import { SimplePool, nip19 } from 'nostr-tools';
import api from '../Utils/apiClient';
import { rankRelays } from '../Utils/relayScoring';
import { shortNpub } from '../Utils/npubDisplay';
import type { Consultation } from './Home';

/** Real shape of a row from GET /db_api/my_client_bookings — mirrors the backend's
 *  ClientBookingWithLawyerNpub (structs/database.rs), no camelCase rename applied there. */
interface ClientBooking {
  id: number;
  lawyer_id: number;
  lawyer_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
  pending_reschedule: { id: number; requested_start_time: string; requested_end_time: string } | null;
  pending_refund: { id: number; status: string; amount_sats: number; original_rail: string } | null;
}

const POLL_MS = 30_000;

const RELAYS = [
  "wss://relay.damus.io",
  "wss://eden.nostr.land",
  "wss://nos.lol",
  "wss://nostr.wine",
  "wss://nostr.bitcoiner.social",
  "wss://feeds.nostr.band",
  "wss://relay.snort.social",
  "wss://nostr.oxtr.dev",
  "wss://relay.primal.net",
  "wss://purplerelay.com",
];

/** "Ready to join" means the session has started (or starts within a few minutes)
 *  and hasn't ended — not simply "some day in the future." Everything else before
 *  the window is 'upcoming', everything after end_time is 'completed'. */
const READY_WINDOW_MS = 5 * 60 * 1000;

function classifyStatus(start: Date, end: Date, now: Date): Consultation['status'] {
  if (now.getTime() >= start.getTime() - READY_WINDOW_MS && now < end) return 'ready';
  if (now < start) return 'upcoming';
  return 'completed';
}

function formatDate(d: Date): string {
  return d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Room id is the lawyer's own id, per this app's room-creation convention
 *  (same as Home.tsx's own JoinSessionPreview call, `room={String(previewLawyer.id)}`). */
function toConsultation(b: ClientBooking, now: Date): Consultation {
  const start = new Date(b.start_time);
  const end = new Date(b.end_time);
  return {
    id: String(b.id),
    slotId: b.id,
    lawyerId: String(b.lawyer_id),
    lawyerNpub: b.lawyer_npub,
    // Placeholder until Nostr enrichment resolves — never left as a raw npub if a
    // display name is available, but never fabricated if one isn't.
    lawyerName: b.lawyer_npub ? shortNpub(b.lawyer_npub) : 'Unknown lawyer',
    date: formatDate(start),
    time: formatTime(start),
    duration: Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)),
    // Awaiting-lawyer-review bookings stay flagged even past their scheduled time —
    // a silently-expired unconfirmed booking should still read as "needs attention,"
    // not roll into "completed" and disappear from view. A cancelled booking is its
    // own terminal state regardless of confirmation or timing.
    status: b.status === 'cancelled'
      ? 'cancelled'
      : b.attorney_confirmed ? classifyStatus(start, end, now) : 'pending_verification',
    // `reason` is the closest thing the booking model has to a subject line, and the
    // backend does return it (ClientBookingWithLawyerNpub), so surface it rather than
    // leaving the card's matter row permanently blank. Still undefined when absent:
    // blank beats fabricated.
    matter: b.reason?.trim() || undefined,
    room: String(b.lawyer_id),
    pendingReschedule: b.pending_reschedule
      ? {
          id: b.pending_reschedule.id,
          requestedStartTime: b.pending_reschedule.requested_start_time,
          requestedEndTime: b.pending_reschedule.requested_end_time,
        }
      : undefined,
    pendingRefund: b.pending_refund
      ? {
          id: b.pending_refund.id,
          status: b.pending_refund.status,
          amountSats: b.pending_refund.amount_sats,
          originalRail: b.pending_refund.original_rail,
        }
      : undefined,
  };
}

/**
 * Fetches the authenticated client's real bookings across every lawyer
 * (GET /db_api/my_client_bookings) and enriches each with the lawyer's Nostr
 * display name in the background. Shared by the Dashboard's upcoming-conference
 * ribbon and the full Consultations page, so both reflect one real fetch instead
 * of two independent copies that could drift out of sync with each other.
 */
export function useMyConsultations() {
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Cache resolved lawyer names by npub across polls, so a background refetch
    // doesn't destructively reset a name that already resolved back to the
    // shortened-npub placeholder while a fresh relay lookup is in flight.
    const resolvedNames = new Map<string, string>();

    const fetchBookings = async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<ClientBooking[]>('/db_api/my_client_bookings');
        if (cancelled) return;
        const now = new Date();
        setConsultations(
          data.map((b) => {
            const c = toConsultation(b, now);
            const cached = b.lawyer_npub ? resolvedNames.get(b.lawyer_npub) : undefined;
            return cached ? { ...c, lawyerName: cached } : c;
          })
        );

        // Enrich lawyer names from Nostr kind-0 metadata, same relay list/pattern
        // the landing carousel uses. Best-effort: a lawyer whose profile never resolves keeps
        // the shortened-npub placeholder rather than blocking the page.
        const authors = data
          .map((b) => {
            if (!b.lawyer_npub || resolvedNames.has(b.lawyer_npub)) return null;
            try {
              const { type, data: pk } = nip19.decode(b.lawyer_npub);
              return type === 'npub' ? { lawyerId: b.lawyer_id, pk: pk as string } : null;
            } catch { return null; }
          })
          .filter((v): v is { lawyerId: number; pk: string } => v !== null);

        if (authors.length === 0) return;

        const pool = new SimplePool();
        const pubkeys = authors.map((a) => a.pk);
        const relays = await rankRelays(pool, RELAYS);
        let settled = false;
        const finish = () => { if (!settled) { settled = true; pool.close(relays); } };

        try {
          const sub = pool.subscribeMany(relays, { kinds: [0], authors: pubkeys }, {
            onevent: (ev) => {
              if (cancelled) return;
              try {
                const meta = JSON.parse(ev.content);
                const name = meta.display_name || meta.name;
                if (!name?.trim()) return;
                const match = authors.find((a) => a.pk === ev.pubkey);
                if (!match) return;
                const npub = data.find((b) => b.lawyer_id === match.lawyerId)?.lawyer_npub;
                if (npub) resolvedNames.set(npub, name.trim());
                setConsultations((prev) =>
                  prev.map((c) =>
                    c.lawyerId === String(match.lawyerId) ? { ...c, lawyerName: name.trim() } : c
                  )
                );
              } catch { /* malformed metadata — keep the placeholder */ }
            },
            oneose: finish,
          });
          setTimeout(() => { sub.close(); finish(); }, 6000);
        } catch { finish(); }
      } catch {
        if (!cancelled) setError('Could not load your consultations. Please refresh to try again.');
      } finally {
        if (!cancelled && showSpinner) setLoading(false);
      }
    };

    fetchBookings(true);
    const interval = setInterval(() => fetchBookings(false), POLL_MS);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  const refetch = () => {
    api.get<ClientBooking[]>('/db_api/my_client_bookings').then(({ data }) => {
      const now = new Date();
      setConsultations(data.map((b) => toConsultation(b, now)));
    }).catch(() => { /* best-effort refetch after an action; polling will retry */ });
  };


  return { consultations, loading, error, refetch };
}
