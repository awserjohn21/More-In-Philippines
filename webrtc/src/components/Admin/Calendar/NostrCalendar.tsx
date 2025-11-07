import { SimplePool, Filter, Event } from 'nostr-tools';

export interface CalendarEvent {
  id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: 'booked' | 'unavailable';
  reason: string | null;
}

interface NostrCalendarConfig {
  relays: string[];
  userPublicKey: string;
  timeoutMs?: number;
}

export function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const c of cookies) {
    const [k, ...v] = c.split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function waitForCookie(name: string, interval = 100, timeout = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    const start = Date.now();

    const check = () => {
      const value = getCookie(name);
      if (value) {
        clearInterval(timer);
        resolve(value);
      } else if (Date.now() - start > timeout) {
        clearInterval(timer);
        reject(new Error(`Cookie "${name}" not found within timeout`));
      }
    };

    const timer = setInterval(check, interval);
    check(); // run immediately too
  });
}



/**
 * Fetches calendar events from Nostr relays and transforms them into CalendarEvent format
 * @param config Configuration object with relays, user public key, and optional timeout
 * @returns Promise resolving to an array of CalendarEvent objects
 */
export async function fetchNostrCalendarEvents(
  config: NostrCalendarConfig
): Promise<CalendarEvent[]> {
  const { relays, userPublicKey, timeoutMs = 5000 } = config;
  
  const pool = new SimplePool();
  const calendarEvents: CalendarEvent[] = [];

  try {
    // Filter for both date-based (31922) and time-based (31923) calendar events
    const filter: Filter = {
      kinds: [31922, 31923],
      authors: [userPublicKey],
    };

    // Fetch events from relays with timeout
    const events = await pool.querySync(relays, filter);

    // Transform Nostr events to CalendarEvent format
    for (const event of events) {
      try {
        const calendarEvent = transformNostrEventToCalendarEvent(event);
        if (calendarEvent) {
          calendarEvents.push(calendarEvent);
        }
      } catch (error) {
        console.error(`Error transforming Nostr event ${event.id}:`, error);
      }
    }

    return calendarEvents;
  } catch (error) {
    console.error('Error fetching Nostr calendar events:', error);
    return [];
  } finally {
    pool.close(relays);
  }
}

/**
 * Transforms a single Nostr event into a CalendarEvent
 */
function transformNostrEventToCalendarEvent(event: Event): CalendarEvent | null {
  const { kind, content, tags, id } = event;

  // Extract relevant tags
  const startTag = tags.find(tag => tag[0] === 'start');
  const endTag = tags.find(tag => tag[0] === 'end');
  const titleTag = tags.find(tag => tag[0] === 'title');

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
    client_id: null, // Nostr events don't have client_id
    start_time: startTime,
    end_time: endTime,
    status: 'unavailable', // Treat Nostr calendar events as unavailable slots
    reason: titleTag?.[1] || content || null,
  };
}

/**
 * Example usage in your useEffect:
 * 
 * const allEvents = await Promise.all([
 *   fetchUnavailableSlots(),
 *   fetchNostrCalendarEvents({
 *     relays: ['wss://relay.damus.io', 'wss://relay.nostr.band'],
 *     userPublicKey: 'YOUR_PUBLIC_KEY_HEX'
 *   })
 * ]);
 * 
 * const combinedEvents = [...allEvents[0], ...allEvents[1]];
 * setEvents(combinedEvents);
 */