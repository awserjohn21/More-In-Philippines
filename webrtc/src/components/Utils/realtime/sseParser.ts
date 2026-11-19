// Reads the live change feed the server sends while the app is open, one message at a time. If it
// misreads a message, a booking screen or bell would not update until the user reloads. This runs
// when the user is signed in and the server announces a change to their bookings or bell.

export interface SseEvent {
  type: string;
  data: unknown;
}

/**
 * Splits buffered text into complete events. A network chunk can end mid-event, so the
 * unfinished tail comes back as `rest` to be prepended to the next chunk.
 */
export function parseSseChunk(buffer: string): { events: SseEvent[]; rest: string } {
  const frames = buffer.replace(/\r\n?/g, '\n').split('\n\n');
  const rest = frames.pop() ?? '';
  const events: SseEvent[] = [];

  for (const frame of frames) {
    let type = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') type = value;
      else if (field === 'data') dataLines.push(value);
    }
    if (dataLines.length === 0) continue;
    try {
      events.push({ type, data: JSON.parse(dataLines.join('\n')) });
    } catch {
      // One unreadable event must not stop the ones after it.
    }
  }
  return { events, rest };
}
