import { useCallback, useEffect, useState } from 'react';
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
}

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
    lawyerId: String(b.lawyer_id),
    // Placeholder until Nostr enrichment resolves — never left as a raw npub if a
    // display name is available, but never fabricated if one isn't.
    lawyerName: b.lawyer_npub ? shortNpub(b.lawyer_npub) : 'Unknown lawyer',
    date: formatDate(start),
    time: formatTime(start),
    duration: Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)),
    // Awaiting-lawyer-review bookings stay flagged even past their scheduled time —
    // a silently-expired unconfirmed booking should still read as "needs attention,"
    // not roll into "completed" and disappear from view.
    status: b.attorney_confirmed ? classifyStatus(start, end, now) : 'pending_verification',
    // `reason` is the closest thing the booking model has to a subject line, and the
    // backend does return it (ClientBookingWithLawyerNpub), so surface it rather than
    // leaving the card's matter row permanently blank. Still undefined when absent:
    // blank beats fabricated.
    matter: b.reason?.trim() || undefined,
    room: String(b.lawyer_id),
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
  /** Bumped to re-run the fetch. Needed once a booking can be mutated in-session —
   *  without it a rescheduled card keeps showing the old time until a full reload. */
  const [reloadTick, setReloadTick] = useState(0);
  const refetch = useCallback(() => setReloadTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;

    const fetchBookings = async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<ClientBooking[]>('/db_api/my_client_bookings');
        if (cancelled) return;
        const now = new Date();
        setConsultations(data.map((b) => toConsultation(b, now)));

        // Enrich lawyer names from Nostr kind-0 metadata, same relay list/pattern
        // lawyers.tsx uses. Best-effort: a lawyer whose profile never resolves keeps
        // the shortened-npub placeholder rather than blocking the page.
        const authors = data
          .map((b) => {
            if (!b.lawyer_npub) return null;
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
        if (!cancelled) setLoading(false);
      }
    };

    fetchBookings();
    return () => { cancelled = true; };
  }, [reloadTick]);

  return { consultations, loading, error, refetch };
}
