import { parseSseChunk } from '../../components/Utils/realtime/sseParser';

describe('parseSseChunk', () => {
  it('splits complete frames and keeps the partial tail', () => {
    const { events, rest } = parseSseChunk(
      'event: booking.updated\ndata: {"booking_id":1}\n\nevent: activity.updated\ndata: {}\n\nevent: booking.upd',
    );
    expect(events).toEqual([
      { type: 'booking.updated', data: { booking_id: 1 } },
      { type: 'activity.updated', data: {} },
    ]);
    expect(rest).toBe('event: booking.upd');
  });

  it('skips comments and pings', () => {
    const { events, rest } = parseSseChunk(': connected\n\n: ping\n\nevent: resync\ndata: {}\n\n');
    expect(events).toEqual([{ type: 'resync', data: {} }]);
    expect(rest).toBe('');
  });

  it('drops a frame with invalid JSON data', () => {
    const { events } = parseSseChunk('event: booking.updated\ndata: {nope\n\nevent: resync\ndata: {}\n\n');
    expect(events).toEqual([{ type: 'resync', data: {} }]);
  });

  it('reassembles a frame split across chunks', () => {
    const first = parseSseChunk('event: booking.updated\nda');
    expect(first.events).toEqual([]);
    const second = parseSseChunk(first.rest + 'ta: {"booking_id":7}\n\n');
    expect(second.events).toEqual([{ type: 'booking.updated', data: { booking_id: 7 } }]);
  });
});
