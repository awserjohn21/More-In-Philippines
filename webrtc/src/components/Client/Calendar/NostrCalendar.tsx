import { SimplePool, Filter, Event } from 'nostr-tools';
import { nip19 } from 'nostr-tools';
import { rankRelays } from '../../Utils/relayScoring';

interface Npub {
    npub: string;
}

export interface UnavailableSlot {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable' | 'cancelled';
  reason: string | null;
}

export interface UnavailableSlotsWithNpub {
    npub: Npub;
    slots: UnavailableSlot[];
}

interface LawyerNostrConfig {
  relays: string[];
  lawyerPublicKey: string;
  lawyerId: number;
  timeoutMs?: number;
}

/**
 * Fetches calendar events from Nostr relays for a specific lawyer
 * and transforms them into UnavailableSlot format
 * @param config Configuration object with relays, lawyer public key, lawyer ID, and optional timeout
 * @returns Promise resolving to an array of UnavailableSlot objects
 */
export async function fetchLawyerNostrCalendarEvents(
  config: LawyerNostrConfig
): Promise<UnavailableSlot[]> {
  const { relays, lawyerPublicKey, lawyerId } = config;
  
  const pool = new SimplePool();
  const unavailableSlots: UnavailableSlot[] = [];
  let rankedRelays = relays;

  try {
    // Filter for both date-based (31922) and time-based (31923) calendar events
    const filter: Filter = {
      kinds: [31922, 31923],
      authors: [nip19.decode(lawyerPublicKey).data as string],
    };

    // Fetch events from the fastest reachable relays; a dead relay in `relays`
    // scores Infinity and is dropped instead of stalling this query.
    rankedRelays = await rankRelays(pool, relays);
    const events = await pool.querySync(rankedRelays, filter);
    console.log(`Fetched ${events.length} Nostr events for lawyer ID ${lawyerId}`);

    // Transform Nostr events to UnavailableSlot format
    for (const event of events) {
      try {
        const slot = transformNostrEventToUnavailableSlot(event, lawyerId);
        if (slot) {
          unavailableSlots.push(slot);
        }
      } catch (error) {
        console.error(`Error transforming Nostr event ${event.id}:`, error);
      }
    }

    // console.log(`Fetched ${unavailableSlots.length} Nostr calendar events for lawyer ID ${lawyerId}`);
    return unavailableSlots;
  } catch (error) {
    console.error('Error fetching lawyer Nostr calendar events:', error);
    return [];
  } finally {
    pool.close(rankedRelays);
  }
}

/**
 * Transforms a single Nostr event into an UnavailableSlot
 */
function transformNostrEventToUnavailableSlot(
  event: Event,
  lawyerId: number
): UnavailableSlot | null {
  const { kind, content, tags, id } = event;

  // Extract relevant tags
  const startTag = tags.find(tag => tag[0] === 'start');
  const endTag = tags.find(tag => tag[0] === 'end');

  let startTime: string;
  let endTime: string;

  if (kind === 31922) {
    // Date-based event (whole day)
    if (!startTag || !startTag[1]) {
      console.warn(`Date-based event ${id} missing start tag`);
      return null;
    }

    // startTag[1] should be in format "YYYY-MM-DD"
    const dateStr = startTag[1];
    startTime = `${dateStr}T00:00:00`;
    endTime = `${dateStr}T23:59:59.999`;

  } else if (kind === 31923) {
    // Time-based event
    if (!startTag || !startTag[1] || !endTag || !endTag[1]) {
      console.warn(`Time-based event ${id} missing start or end tag`);
      return null;
    }

    // Convert unix timestamps to ISO strings
    const startUnix = parseInt(startTag[1], 10);
    const endUnix = parseInt(endTag[1], 10);

    if (isNaN(startUnix) || isNaN(endUnix)) {
      console.warn(`Invalid timestamp in event ${id}`);
      return null;
    }

    startTime = new Date(startUnix * 1000).toISOString();
    endTime = new Date(endUnix * 1000).toISOString();

  } else {
    return null;
  }

  // Generate a unique numeric ID from the Nostr event id
  // Using a simple hash function to convert hex string to number
  const numericId = parseInt(id.substring(0, 8), 16);

  return {
    id: numericId,
    lawyer_id: lawyerId,
    client_id: null, // Nostr events don't have client_id
    start_time: startTime,
    end_time: endTime,
    status: 'unavailable', // Treat Nostr calendar events as unavailable slots
    reason: content || null,
  };
}